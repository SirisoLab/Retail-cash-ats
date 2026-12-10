// Login: akun di data/users.json (password di-hash scrypt + salt), sesi di server (token acak 256-bit; yang disimpan
// hanya hash SHA-256 token), dan pembatasan percobaan login per IP & per username (anti brute force).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './store.js';

// ---------- password ----------
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
const KEYLEN = 32;
export const MIN_PASSWORD = 10;

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw).normalize('NFKC'), salt, KEYLEN, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

function verifyPassword(pw, stored) {
  return new Promise((resolve) => {
    const [alg, N, r, p, saltB64, keyB64] = String(stored || '').split('$');
    if (alg !== 'scrypt') return resolve(false);
    const want = Buffer.from(keyB64 || '', 'base64');
    if (want.length !== KEYLEN) return resolve(false);
    crypto.scrypt(String(pw).normalize('NFKC'), Buffer.from(saltB64, 'base64'), KEYLEN,
      { N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem },
      (err, key) => resolve(!err && crypto.timingSafeEqual(key, want)));
  });
}
// hash palsu: username yang tidak ada tetap menjalankan scrypt -> waktu respons sama, username tidak bisa ditebak
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

// ---------- akun ----------
const USERS_FILE = path.join(DATA_DIR, 'users.json');
let usersCache = { mtime: -1, users: {} };
export const normUser = (u) => String(u ?? '').trim().toLowerCase();
export const validUsername = (u) => /^[a-z0-9._-]{3,32}$/.test(u);

export function loadUsers() {
  let mtime = 0;
  try { mtime = fs.statSync(USERS_FILE).mtimeMs; } catch { /* belum ada */ }
  if (mtime !== usersCache.mtime) usersCache = { mtime, users: readJson('users.json', { users: {} }).users || {} };
  return usersCache.users;
}
export function saveUsers(users) {
  writeJson('users.json', { users });
  usersCache.mtime = -1;
}
export const hasUsers = () => Object.keys(loadUsers()).length > 0;

// ---------- pembatasan percobaan login ----------
// IP      : 5 gagal dalam 15 menit -> dikunci 15 menit, berlipat dua tiap kali dikunci lagi (maks. 24 jam)
// username: 10 gagal dalam 15 menit -> dikunci 15 menit (berlipat dua, maks. 24 jam)
// Selama terkunci password tidak diperiksa sama sekali, jadi tebakan saat terkunci tidak berguna.
const WINDOW = 15 * 60e3, MAX_LOCK = 24 * 3600e3;
const LIMITS = { ip: 5, user: 10 };
const fails = new Map(); // "ip:1.2.3.4" | "user:budi" -> { count, first, lockUntil, strikes }

function lockLeft(key) {
  const f = fails.get(key);
  return f && f.lockUntil > Date.now() ? f.lockUntil - Date.now() : 0;
}
function addFail(key, limit) {
  const now = Date.now();
  let f = fails.get(key);
  if (!f || now - f.first > WINDOW) f = { count: 0, first: now, lockUntil: 0, strikes: f?.strikes || 0 };
  f.count++;
  if (f.count >= limit) {
    f.strikes++;
    f.lockUntil = now + Math.min(MAX_LOCK, WINDOW * 2 ** (f.strikes - 1));
    f.count = 0; f.first = now;
  }
  fails.set(key, f);
}
setInterval(() => { // bersihkan catatan lama
  const now = Date.now();
  for (const [k, f] of fails) if (f.lockUntil < now && now - f.first > MAX_LOCK) fails.delete(k);
}, 3600e3).unref();

// ---------- sesi ----------
const SESSION_MAX = 30 * 24 * 3600e3; // berlaku maksimal 30 hari
const SESSION_IDLE = 7 * 24 * 3600e3; // keluar otomatis bila 7 hari tidak dipakai
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const sessions = new Map(Object.entries(readJson('sessions.json', {}))); // hash token -> { user, created, seen, ip }
let saveT = null;
const saveSessions = () => { clearTimeout(saveT); saveT = setTimeout(() => writeJson('sessions.json', Object.fromEntries(sessions)), 2000); };

function createSession(user, ip) {
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(sha(token), { user, created: Date.now(), seen: Date.now(), ip });
  saveSessions();
  return token;
}

export function sessionUser(token) {
  if (!token || token.length > 100) return null;
  const h = sha(token), s = sessions.get(h);
  if (!s) return null;
  const now = Date.now(), u = loadUsers()[s.user];
  // akun dihapus / password diganti setelah sesi dibuat -> sesi tidak berlaku
  if (!u || now - s.created > SESSION_MAX || now - s.seen > SESSION_IDLE || (u.pwChangedAt || 0) > s.created) {
    sessions.delete(h); saveSessions(); return null;
  }
  if (now - s.seen > 60e3) { s.seen = now; saveSessions(); }
  return s.user;
}
export function destroySession(token) {
  if (token && sessions.delete(sha(token))) saveSessions();
}

// ---------- catatan login ----------
function logAuth(ip, user, result) {
  const line = `${new Date().toISOString()}\t${ip}\t${String(user).slice(0, 40).replace(/[^\w.@-]/g, '?')}\t${result}\n`;
  fs.appendFile(path.join(DATA_DIR, 'auth.log'), line, () => {});
}

// ---------- proses login ----------
// Hasil: { ok, token, user } | { ok:false, status, error, retryAfter }
export async function login(rawUser, password, ip) {
  const started = Date.now();
  const user = normUser(rawUser);
  const pw = String(password ?? '');
  const ipKey = 'ip:' + ip, userKey = 'user:' + user;
  const wait = Math.max(lockLeft(ipKey), user ? lockLeft(userKey) : 0);
  if (wait) {
    logAuth(ip, user, 'locked');
    return { ok: false, status: 429, retryAfter: Math.ceil(wait / 1000), error: 'Terlalu banyak percobaan gagal. Coba lagi nanti.' };
  }
  const u = validUsername(user) ? loadUsers()[user] : null;
  const ok = (await verifyPassword(pw.slice(0, 200), u?.hash || DUMMY_HASH)) && !!u && pw.length > 0;
  // waktu respons minimal 700 ms untuk semua hasil: memperlambat tebakan & menyamarkan perbedaan waktu
  const rest = 700 - (Date.now() - started);
  if (rest > 0) await new Promise((r) => setTimeout(r, rest));
  if (!ok) {
    addFail(ipKey, LIMITS.ip);
    if (user) addFail(userKey, LIMITS.user);
    logAuth(ip, user, 'fail');
    const w = Math.max(lockLeft(ipKey), user ? lockLeft(userKey) : 0);
    return w
      ? { ok: false, status: 429, retryAfter: Math.ceil(w / 1000), error: 'Terlalu banyak percobaan gagal. Coba lagi nanti.' }
      : { ok: false, status: 401, error: 'Username atau password salah.' };
  }
  fails.delete(ipKey); fails.delete(userKey);
  logAuth(ip, user, 'ok');
  return { ok: true, user, token: createSession(user, ip) };
}
