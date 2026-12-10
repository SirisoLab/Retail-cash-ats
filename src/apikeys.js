// API key untuk menarik harga dari luar aplikasi (/api/v1/...).
// - Key acak 256-bit, format "ats_<43 karakter>". Yang disimpan hanya hash SHA-256-nya (data/api-keys.json),
//   jadi key yang hilang tidak bisa dilihat lagi: buat baru lalu cabut yang lama.
// - data/api-keys.json hanya ditulis oleh scripts/apikey.js; server cuma membaca (dimuat ulang otomatis bila berubah),
//   statistik pemakaian ditulis server ke data/api-usage.json. Dengan begitu keduanya tidak saling menimpa.
// - Pembatasan: key salah 10x dalam 15 menit dari satu IP -> IP dikunci 15 menit (berlipat dua, maks. 24 jam);
//   per key maksimal API_RATE_PER_MIN permintaan per menit (default 120).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './store.js';

const KEYS_FILE = path.join(DATA_DIR, 'api-keys.json');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const validKeyName = (n) => /^[a-z0-9._-]{2,40}$/.test(n);

// ---------- penyimpanan key ----------
let keysCache = { mtime: -1, list: [], byHash: new Map() };
export function loadKeys() {
  let mtime = 0;
  try { mtime = fs.statSync(KEYS_FILE).mtimeMs; } catch { /* belum ada */ }
  if (mtime !== keysCache.mtime) {
    const list = readJson('api-keys.json', { keys: [] }).keys || [];
    keysCache = { mtime, list, byHash: new Map(list.map((k) => [k.hash, k])) };
  }
  return keysCache.list;
}
export function saveKeys(list) {
  writeJson('api-keys.json', { keys: list });
  keysCache.mtime = -1;
}
export function newKey(name) {
  const key = 'ats_' + crypto.randomBytes(32).toString('base64url');
  return { key, record: { id: crypto.randomBytes(6).toString('hex'), name, prefix: key.slice(0, 10), hash: sha(key), createdAt: new Date().toISOString() } };
}

// ---------- statistik pemakaian ----------
const usage = readJson('api-usage.json', {}); // id key -> { lastUsedAt, lastIp, count }
let usageT = null;
const saveUsage = () => { clearTimeout(usageT); usageT = setTimeout(() => writeJson('api-usage.json', usage), 5000); };
export const readUsage = () => readJson('api-usage.json', {});

function logApi(ip, name, pathname, result) {
  const line = `${new Date().toISOString()}\t${ip}\t${name}\t${pathname.slice(0, 80).replace(/[^\w./-]/g, '?')}\t${result}\n`;
  fs.appendFile(path.join(DATA_DIR, 'api.log'), line, () => {});
}

// ---------- pembatasan ----------
const WINDOW = 15 * 60e3, MAX_LOCK = 24 * 3600e3, MAX_BAD = 10;
const bad = new Map(); // ip -> { count, first, lockUntil, strikes }
const rate = new Map(); // id key -> { start, count }
let RATE = 120;
export const setRateLimit = (n) => { if (Number(n) >= 1) RATE = Math.floor(Number(n)); };

function lockLeft(ip) {
  const f = bad.get(ip);
  return f && f.lockUntil > Date.now() ? f.lockUntil - Date.now() : 0;
}
function addBad(ip) {
  const now = Date.now();
  let f = bad.get(ip);
  if (!f || now - f.first > WINDOW) f = { count: 0, first: now, lockUntil: 0, strikes: f?.strikes || 0 };
  if (++f.count >= MAX_BAD) {
    f.strikes++;
    f.lockUntil = now + Math.min(MAX_LOCK, WINDOW * 2 ** (f.strikes - 1));
    f.count = 0; f.first = now;
  }
  bad.set(ip, f);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of bad) if (f.lockUntil < now && now - f.first > MAX_LOCK) bad.delete(k);
  for (const [k, r] of rate) if (now - r.start > 120e3) rate.delete(k);
}, 3600e3).unref();

// Ambil key dari header "Authorization: Bearer <key>" atau "X-API-Key: <key>". Key di URL (?key=) sengaja tidak diterima:
// URL tercatat di log proxy/Cloudflare/riwayat browser.
export function keyFromRequest(req) {
  const auth = String(req.headers.authorization || '');
  const m = auth.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : String(req.headers['x-api-key'] || '').trim() || null;
}

// Hasil: { ok:true, key } | { ok:false, status, error, retryAfter? }
export function checkKey(token, ip, pathname) {
  const wait = lockLeft(ip);
  if (wait) return { ok: false, status: 429, retryAfter: Math.ceil(wait / 1000), error: 'Terlalu banyak API key salah dari alamat ini. Coba lagi nanti.' };
  if (!token) return { ok: false, status: 401, error: 'API key wajib dikirim di header Authorization: Bearer <key> atau X-API-Key.' };
  loadKeys();
  const k = token.length <= 100 && token.startsWith('ats_') ? keysCache.byHash.get(sha(token)) : null;
  if (!k) {
    addBad(ip);
    logApi(ip, '-', pathname, 'bad-key');
    return { ok: false, status: 401, error: 'API key tidak valid atau sudah dicabut.' };
  }
  const now = Date.now();
  let r = rate.get(k.id);
  if (!r || now - r.start >= 60e3) { r = { start: now, count: 0 }; rate.set(k.id, r); }
  if (++r.count > RATE) {
    if (r.count === RATE + 1) logApi(ip, k.name, pathname, 'rate-limited');
    return { ok: false, status: 429, retryAfter: Math.ceil((r.start + 60e3 - now) / 1000), error: `Batas ${RATE} permintaan per menit per key terlampaui.` };
  }
  const u = (usage[k.id] ||= { count: 0 });
  u.count++; u.lastUsedAt = new Date(now).toISOString(); u.lastIp = ip;
  saveUsage();
  logApi(ip, k.name, pathname, 'ok');
  return { ok: true, key: k, rate: { limit: RATE, remaining: Math.max(0, RATE - r.count), reset: Math.ceil((r.start + 60e3 - now) / 1000) } };
}
