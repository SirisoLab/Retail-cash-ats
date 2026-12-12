// Retail - ATS: server lokal. Jalankan: node server.js  -> http://localhost:3000
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { AccurateClient } from './src/accurate.js';
import { ROOT, DATA_DIR, readJson, writeJson, loadConfig } from './src/store.js';
import { parseWorkbook, parseSimpleTable, parseSchneiderPriceList, inspectWorkbook, normalizeKey } from './src/importer.js';
import { matchItems } from './src/matcher.js';
import { login, sessionUser, destroySession, hasUsers } from './src/auth.js';
import { keyFromRequest, checkKey, setRateLimit } from './src/apikeys.js';
import { buildProducts, makePricing, priceRow, PPN_RATE, manualTemplateXlsx } from './src/catalog.js';

// ---- .env ----
function loadEnv() {
  const env = { ...process.env };
  try {
    for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const i = line.indexOf('=');
      const k = line.slice(0, i).trim();
      if (!(k in env)) env[k] = line.slice(i + 1).trim();
    }
  } catch { /* .env opsional */ }
  return env;
}
const env = loadEnv();
if (!env.ACCURATE_API_TOKEN || !env.ACCURATE_SIGNATURE_SECRET) {
  console.error('ACCURATE_API_TOKEN / ACCURATE_SIGNATURE_SECRET belum diisi di file .env');
  process.exit(1);
}
const accurate = new AccurateClient({
  token: env.ACCURATE_API_TOKEN, secret: env.ACCURATE_SIGNATURE_SECRET, dbId: env.ACCURATE_DB_ID,
});
setRateLimit(env.API_RATE_PER_MIN);

// ---- state ----
let cache = readJson('cache.json', { items: [], syncedAt: null });
let pl = readJson('pl.json', { entries: [], importedAt: null, report: [], ambiguous: 0 });
let matches = readJson('matches.json', {});
// PL tambahan: price list resmi Schneider (Material Reference + Price List). Prioritas di bawah file "Harga PL + Disc".
let plx = readJson('pl-extra.json', { entries: [], importedAt: null, title: null });
let manual = readJson('manual-pl.json', {}); // itemId -> harga PL yang diisi manual (prioritas tertinggi)
const sync = { running: false, phase: null, done: 0, total: 0, error: null };

let dataVersion = 0; // naik setiap item / harga PL / PL manual berubah (indeks kode API dibangun ulang)

function rematch() {
  dataVersion++;
  const r = matchItems(cache.items, pl.entries);
  matches = r.matches;
  pl.ambiguous = r.ambiguous;
  if (plx.entries.length) {
    // PL tambahan hanya mengisi item yang belum punya harga; deskripsinya disimpan untuk semua item yang cocok
    // (dipakai menebak lini produk bila nama item di Accurate kurang jelas).
    const x = matchItems(cache.items, plx.entries);
    const bySku = new Map(plx.entries.map((e) => [normalizeKey(e.sku), e]));
    let added = 0;
    for (const [id, m] of Object.entries(x.matches)) {
      const desc = bySku.get(normalizeKey(m.sku))?.desc || undefined;
      if (matches[id]) { if (desc) matches[id].desc = desc; continue; }
      matches[id] = { ...m, src: 'pl2', desc };
      added++;
    }
    Object.assign(plx, { matched: Object.keys(x.matches).length, added, ambiguous: x.ambiguous });
  }
  writeJson('matches.json', matches);
  writeJson('pl.json', pl);
}
// cocokkan ulang saat server mulai: hasil impor lewat terminal (npm run import-pl) dan PL tambahan selalu digabung
if (cache.items.length && (pl.entries.length || plx.entries.length)) rematch();

// ---- sinkronisasi Accurate ----
const FIELDS = 'id,no,name,unitPrice,availableToSell,itemTypeName,suspended';
const PAGE = 100;

async function callRetry(path, params) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await accurate.call(path, params);
      if (r.s === false) throw new Error(JSON.stringify(r.d).slice(0, 200));
      return r;
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise((res) => setTimeout(res, 800 * attempt));
    }
  }
}
const fetchPage = (page) => callRetry('item/list.do', { fields: FIELDS, 'sp.page': page, 'sp.pageSize': PAGE });

// jalankan fn untuk tiap elemen dengan n pekerja paralel
async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length) { const k = i++; await fn(list[k], k); }
  }));
}

// Stok per gudang: Accurate hanya memberikannya lewat item/detail.do (per item), jadi hanya item yang punya stok yang ditanya.
// Hasil per item: wh = [[idGudang, jumlah], ...] (hanya yang tidak nol).
async function syncWarehouses(items) {
  const wl = await callRetry('warehouse/list.do', { fields: 'id,name,suspended', 'sp.pageSize': 100 });
  const warehouses = wl.d.filter((w) => !w.suspended).map((w) => ({ id: w.id, name: w.name }));
  const todo = items.filter((it) => it.stock !== 0);
  Object.assign(sync, { phase: 'gudang', done: 0, total: todo.length });
  const one = async (it) => {
    const r = await callRetry('item/detail.do', { id: it.id });
    it.wh = (r.d?.detailWarehouseData || []).filter((w) => w.balance).map((w) => [w.id, w.balance]);
  };
  let retry = [];
  await pool(todo, 6, async (it) => {
    try { await one(it); } catch { retry.push(it); }
    sync.done++;
  });
  // putaran kedua untuk yang gagal (biasanya kena batas kecepatan API), lebih pelan
  let failed = 0;
  if (retry.length) {
    await new Promise((res) => setTimeout(res, 3000));
    await pool(retry, 2, async (it) => { try { await one(it); } catch (e) { failed++; console.error('Stok gudang gagal', it.no, String(e.message || e).slice(0, 150)); } });
  }
  for (const it of items) if (it.stock === 0 && !it.wh?.length) delete it.wh;
  return { warehouses, failed };
}

async function runSync() {
  if (sync.running) return;
  Object.assign(sync, { running: true, phase: 'item', done: 0, total: 0, error: null });
  try {
    const first = await fetchPage(1);
    const pages = first.sp?.pageCount || 1;
    sync.total = first.sp?.rowCount || first.d.length;
    const rows = new Array(pages);
    rows[0] = first.d;
    sync.done = first.d.length;
    let next = 2;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next <= pages) {
        const p = next++;
        rows[p - 1] = (await fetchPage(p)).d;
        sync.done += rows[p - 1].length;
      }
    }));
    const oldWh = new Map(cache.items.filter((i) => i.wh).map((i) => [i.id, i.wh]));
    cache = {
      syncedAt: new Date().toISOString(),
      warehouses: cache.warehouses || [],
      items: rows.flat().map((x) => ({
        id: x.id, no: x.no, name: x.name, type: x.itemTypeName,
        stock: x.availableToSell ?? 0, price: x.unitPrice ?? 0, suspended: !!x.suspended,
        ...(oldWh.has(x.id) ? { wh: oldWh.get(x.id) } : {}), // sementara pakai data gudang lama
      })),
    };
    writeJson('cache.json', cache);
    rematch();
    const t = Date.now();
    const { warehouses, failed } = await syncWarehouses(cache.items);
    cache.warehouses = warehouses;
    cache.whSyncedAt = new Date().toISOString();
    writeJson('cache.json', cache);
    console.log(`Stok gudang: ${sync.total} item dalam ${Math.round((Date.now() - t) / 1000)} dtk${failed ? `, ${failed} gagal` : ''}`);
    if (failed) sync.error = `${failed} item gagal diambil stok gudangnya, coba tarik ulang`;
  } catch (e) {
    sync.error = String(e.message || e);
    console.error('Sync gagal:', sync.error);
  } finally {
    sync.running = false;
    sync.phase = null;
  }
}

// ---- stok live 1 item (dipanggil saat produk dibuka di Cek cepat) ----
// 1 permintaan item/detail.do per item. Hasil disimpan 20 dtk supaya klik berulang tidak menambah permintaan,
// dan permintaan yang sama yang sedang berjalan dipakai bersama.
const live = new Map(); // id -> { at, data } | { pending }
let saveTimer = null;
async function liveStock(id) {
  const it = cache.items.find((i) => i.id === id);
  if (!it) return null;
  const hit = live.get(id);
  if (hit?.pending) return hit.pending;
  if (hit && Date.now() - hit.at < 20000) return hit.data;
  const pending = (async () => {
    try {
      const r = await callRetry('item/detail.do', { id });
      const d = r.d || {};
      const known = new Set((cache.warehouses || []).map((w) => w.id));
      for (const w of d.detailWarehouseData || []) {
        if (w.balance && !known.has(w.id)) (cache.warehouses ||= []).push({ id: w.id, name: w.name });
      }
      it.stock = d.availableToSell ?? it.stock;
      it.wh = (d.detailWarehouseData || []).filter((w) => w.balance).map((w) => [w.id, w.balance]);
      if (!it.wh.length) delete it.wh;
      const data = { id, stock: it.stock, wh: it.wh || null, at: new Date().toISOString() };
      live.set(id, { at: Date.now(), data });
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => writeJson('cache.json', cache), 5000); // simpan ke cache, digabung
      return data;
    } catch (e) {
      live.delete(id);
      throw e;
    }
  })();
  live.set(id, { pending });
  return pending;
}

// ---- API ----
// Kirim respons, dikompres (brotli/gzip) bila browser/Cloudflare menerimanya. Lewat Cloudflare Tunnel, upload kantor
// yang terbatas jadi penghambat: /api/products 4,6 MB -> ±0,6 MB setelah dikompres.
function send(res, code, headers, buf) {
  const ae = String(res.req?.headers['accept-encoding'] || '');
  if (buf.length > 1024 && /json|text|javascript|svg/.test(headers['Content-Type'] || '')) {
    if (/\bbr\b/.test(ae)) {
      buf = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      headers['Content-Encoding'] = 'br';
    } else if (/\bgzip\b/.test(ae)) {
      buf = zlib.gzipSync(buf, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
    }
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = buf.length;
  res.writeHead(code, headers);
  res.end(buf);
}
// API tidak boleh disimpan cache (Cloudflare / browser): data stok & harga harus selalu terbaru
const json = (res, code, body) =>
  send(res, code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, Buffer.from(JSON.stringify(body)));
// Baca isi request dengan batas ukuran (mencegah memori habis karena upload raksasa)
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const LIMIT_JSON = 512 * 1024, LIMIT_FILE = 30 * 1024 * 1024;
const readBody = (req, limit = LIMIT_JSON) => new Promise((resolve, reject) => {
  if (Number(req.headers['content-length'] || 0) > limit) { req.resume(); return reject(new HttpError(413, 'File terlalu besar')); }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > limit) { req.destroy(); reject(new HttpError(413, 'File terlalu besar')); } else chunks.push(c);
  });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
const readJsonBody = async (req) => {
  try { return JSON.parse((await readBody(req)).toString('utf8')); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Data tidak valid'); }
};

// ---- keamanan ----
// Lewat Cloudflare Tunnel request datang dari cloudflared lokal; IP asli ada di CF-Connecting-IP.
// Header itu hanya dipercaya bila koneksinya memang dari mesin ini (loopback).
function clientIp(req) {
  const remote = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const local = remote === '127.0.0.1' || remote === '::1';
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  return local && cf && cf.length < 64 ? cf : remote;
}
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(String(req.headers['cf-visitor'] || ''));
const cookieName = (req) => (isHttps(req) ? '__Host-ats_sid' : 'ats_sid');
function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    const k = part.slice(0, i).trim();
    if (k === '__Host-ats_sid' || k === 'ats_sid') return part.slice(i + 1).trim();
  }
  return null;
}
const sessionCookie = (req, token, maxAge) =>
  `${cookieName(req)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;

function securityHeaders(req, res) {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data:", "connect-src 'self'",
    "manifest-src 'self'", "worker-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

// Anti CSRF: request yang mengubah data wajib membawa header X-ATS-Request (tidak bisa dikirim situs lain tanpa
// izin CORS, yang memang tidak pernah diberikan) dan, bila ada, Origin harus sama dengan alamat aplikasi.
function sameOrigin(req) {
  if (req.headers['x-ats-request'] !== '1') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// file yang boleh dibuka tanpa login: halaman login & tampilannya, plus manifest/ikon/service worker PWA
// (browser mengambil manifest & ikon tanpa cookie, jadi harus terbuka; isinya tidak memuat data apa pun)
const PUBLIC_FILES = new Set(['/login.html', '/login.js', '/style.css', '/pwa.js', '/sw.js', '/manifest.webmanifest']);
const isPublicFile = (p) => PUBLIC_FILES.has(p) || /^\/icons\/[a-z0-9-]+\.png$/.test(p);

const products = () => buildProducts(cache.items, matches, manual);

// Cocokkan kode dari file impor ke item Accurate: kode item persis, kode tanpa awalan brand ("SE-LR2K0303" -> "LR2K0303"),
// lalu kode pertama di nama item. Kode yang cocok ke lebih dari satu item dianggap ambigu dan dilewati.
function importManual(rows) {
  const exact = new Map(), stripped = new Map(), byName = new Map();
  const add = (map, k, it) => { if (!k) return; map.set(k, map.has(k) ? null : it); };
  for (const it of cache.items) {
    add(exact, normalizeKey(it.no), it);
    add(stripped, normalizeKey(String(it.no).replace(/^[A-Za-z]+-/, '')), it);
    const m = String(it.name ?? '').match(/^\s*[A-Za-z]+[\s-]+([^,\s]+)/);
    if (m) add(byName, normalizeKey(m[1]), it);
  }
  // peta pertama yang memuat kode menentukan hasil (null = ambigu)
  const pick = (k) => { for (const m of [exact, stripped, byName]) if (m.has(k)) return { it: m.get(k), found: true }; return { it: null, found: false }; };
  const res = { updated: 0, same: 0, notFound: [], ambiguous: [] };
  for (const { code, price } of rows) {
    const { it, found } = pick(normalizeKey(code));
    if (!it) {
      (found ? res.ambiguous : res.notFound).push(code);
      continue;
    }
    const m = matches[it.id];
    const auto = m?.pl ?? null; // harga jual Accurate tidak dipakai sebagai harga dasar
    if (auto === price && manual[it.id] == null) { res.same++; continue; } // sama dengan harga otomatis
    manual[it.id] = price;
    res.updated++;
  }
  writeJson('manual-pl.json', manual);
  return res;
}

// ---- API harga untuk sistem lain (/api/v1, pakai API key; dokumentasi: docs/API.md) ----
// Rumus harga: public/pricing.js (sama dengan aplikasi web), lewat src/catalog.js.
// config dibaca ulang hanya bila data/config.json berubah (disimpan dari aplikasi) atau data item berubah
const priceState = { key: null };
function pricing() {
  let mtime = 0;
  try { mtime = fs.statSync(path.join(DATA_DIR, 'config.json')).mtimeMs; } catch { /* belum ada */ }
  const key = `{mtime}:{dataVersion}`;
  if (priceState.key !== key) Object.assign(priceState, { key }, makePricing());
  return priceState;
}
// indeks kode: kode item Accurate persis, lalu kode tanpa awalan brand / kode di nama item / kode di price list
let codeIdx = { v: -1 };
function codeIndex() {
  if (codeIdx.v === dataVersion) return codeIdx;
  const exact = new Map(), loose = new Map();
  const add = (map, k, id) => { if (!k) return; const a = map.get(k); if (!a) map.set(k, [id]); else if (!a.includes(id)) a.push(id); };
  for (const it of cache.items) {
    add(exact, normalizeKey(it.no), it.id);
    add(loose, normalizeKey(String(it.no).replace(/^[A-Za-z]+-/, '')), it.id);
    const m = String(it.name ?? '').match(/^\s*[A-Za-z]+[\s-]+([^,\s]+)/);
    if (m) add(loose, normalizeKey(m[1]), it.id);
    if (matches[it.id]?.sku) add(loose, normalizeKey(matches[it.id].sku), it.id);
  }
  codeIdx = { v: dataVersion, exact, loose };
  return codeIdx;
}

const tierArr = (P, fn) => P.cfg.tierNames.map((name, i) => fn(name, i));
const apiItem = priceRow;

const flag = (v) => /^(1|true|yes|ya)$/i.test(String(v ?? ''));
function apiPrices(sp) {
  const P = pricing();
  const all = products();
  const byId = new Map(all.map((x) => [x.id, x]));
  let list, notFound = null;
  const codes = sp.get('code');
  if (codes != null) {
    const want = [...new Set(codes.split(',').map((s) => s.trim()).filter(Boolean))];
    if (!want.length) throw new HttpError(400, 'Parameter code kosong');
    if (want.length > 200) throw new HttpError(400, 'Maksimal 200 kode per permintaan');
    const idx = codeIndex();
    const seen = new Set();
    list = []; notFound = [];
    for (const c of want) {
      const k = normalizeKey(c);
      const ids = idx.exact.get(k) || idx.loose.get(k);
      if (!ids) { notFound.push(c); continue; }
      for (const id of ids) if (!seen.has(id) && byId.has(id)) { seen.add(id); list.push(byId.get(id)); }
    }
  } else {
    list = all;
  }
  const brand = sp.get('brand');
  if (brand) {
    if (!P.brands.has(brand)) throw new HttpError(400, `Brand "${brand.slice(0, 40)}" tidak dikenal. Lihat /api/v1/brands`);
    list = list.filter((x) => x.brand === brand);
  }
  const q = String(sp.get('q') || '').trim().toUpperCase().slice(0, 100);
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((x) => { const t = `${x.no} ${x.name} ${x.sku || ''}`.toUpperCase(); return words.every((w) => t.includes(w)); });
  }
  if (!flag(sp.get('include_suspended'))) list = list.filter((x) => !x.suspended);
  if (flag(sp.get('in_stock'))) list = list.filter((x) => x.stock > 0);
  if (flag(sp.get('has_price'))) list = list.filter((x) => (x.manual ?? x.pl) != null);

  const limit = Math.min(1000, Math.max(1, parseInt(sp.get('limit'), 10) || 100));
  const total = list.length, pages = Math.max(1, Math.ceil(total / limit));
  const page = Math.max(1, parseInt(sp.get('page'), 10) || 1);
  const items = list.slice((page - 1) * limit, page * limit).map((x) => apiItem(x, P));
  return { currency: 'IDR', ppnRate: PPN_RATE, syncedAt: cache.syncedAt, total, page, pages, limit, items, ...(notFound ? { notFound } : {}) };
}

function apiBrands() {
  const P = pricing();
  const discs = (sk) => tierArr(P, (name, i) => ({ name, discount: sk?.disc?.[i] == null || sk.disc[i] === '' ? null : sk.disc[i] }));
  return {
    tierNames: P.cfg.tierNames, ppnRate: PPN_RATE,
    brands: P.cfg.brands.map((b) => ({
      id: b.id, name: b.name, koef: b.koef || 0, ppnDivisor: b.ppn || 0, round: b.round || 0, discounts: discs(b),
      categories: (b.rules || []).map((r) => ({ id: r.id, name: r.name, koef: r.koef || 0, discounts: discs(r) })),
    })),
  };
}

function handleApiV1(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return json(res, 405, { error: 'API harga hanya untuk membaca (GET)' }); }
  const auth = checkKey(keyFromRequest(req), clientIp(req), url.pathname);
  if (!auth.ok) {
    if (auth.retryAfter) res.setHeader('Retry-After', String(auth.retryAfter));
    if (auth.status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="retail-ats"');
    return json(res, auth.status, { error: auth.error });
  }
  res.setHeader('X-RateLimit-Limit', String(auth.rate.limit));
  res.setHeader('X-RateLimit-Remaining', String(auth.rate.remaining));
  res.setHeader('X-RateLimit-Reset', String(auth.rate.reset));
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/api/v1/prices') return json(res, 200, apiPrices(url.searchParams));
  if (p === '/api/v1/brands') return json(res, 200, apiBrands());
  if (p === '/api/v1/status') {
    const all = products();
    return json(res, 200, {
      key: auth.key.name, syncedAt: cache.syncedAt, stockSyncedAt: cache.whSyncedAt || null, plImportedAt: pl.importedAt,
      items: all.length, itemsWithPrice: all.filter((x) => (x.manual ?? x.pl) != null).length,
    });
  }
  return json(res, 404, { error: 'Endpoint tidak ada. Tersedia: /api/v1/prices, /api/v1/brands, /api/v1/status' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  securityHeaders(req, res);
  try {
    if (!['GET', 'HEAD', 'POST', 'PUT'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD, POST, PUT' }); return res.end(); }
    const url = new URL(req.url, 'http://localhost');
    const isApi = url.pathname.startsWith('/api/');
    // API harga untuk sistem lain: pakai API key, bukan sesi login
    if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) return handleApiV1(req, res, url);
    if (isApi && req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return json(res, 403, { error: 'Permintaan ditolak' });

    // ---- login / logout (tanpa sesi) ----
    if (url.pathname === '/api/auth-state' && req.method === 'GET') return json(res, 200, { ready: hasUsers() });
    if (url.pathname === '/api/login' && req.method === 'POST') {
      if (!hasUsers()) return json(res, 503, { error: 'Belum ada akun. Buat akun dulu di PC server (lihat README).' });
      const body = await readJsonBody(req);
      const r = await login(body?.username, body?.password, clientIp(req));
      if (!r.ok) {
        if (r.retryAfter) res.setHeader('Retry-After', String(r.retryAfter));
        return json(res, r.status, { error: r.error, retryAfter: r.retryAfter || 0 });
      }
      res.setHeader('Set-Cookie', sessionCookie(req, r.token, 30 * 24 * 3600));
      return json(res, 200, { ok: true, user: r.user });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      destroySession(readCookie(req));
      res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
      return json(res, 200, { ok: true });
    }

    // ---- semua yang lain wajib login ----
    const user = sessionUser(readCookie(req));
    if (!user) {
      if (isApi) return json(res, 401, { error: 'Silakan login' });
      if (!isPublicFile(url.pathname)) {
        if (url.pathname === '/' || url.pathname === '/index.html') { res.writeHead(302, { Location: '/login.html', 'Cache-Control': 'no-store' }); return res.end(); }
        res.writeHead(401, { 'Cache-Control': 'no-store' }); return res.end();
      }
    } else if (url.pathname === '/login.html') {
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end();
    }
    if (url.pathname === '/api/me') return json(res, 200, { user });

    if (url.pathname === '/api/status') {
      return json(res, 200, {
        sync, syncedAt: cache.syncedAt, total: cache.items.length,
        pl: { importedAt: pl.importedAt, count: pl.entries.length, report: pl.report, ambiguous: pl.ambiguous, matched: Object.values(matches).filter((m) => m.src !== 'pl2').length },
        plExtra: plx.importedAt ? { importedAt: plx.importedAt, title: plx.title, count: plx.entries.length, matched: plx.matched || 0, added: plx.added || 0 } : null,
        manual: Object.keys(manual).length,
        db: accurate.dbName || null,
      });
    }
    if (url.pathname === '/api/products' && req.method === 'GET') {
      return json(res, 200, { syncedAt: cache.syncedAt, whSyncedAt: cache.whSyncedAt || null, warehouses: cache.warehouses || [], items: products() });
    }
    if (url.pathname === '/api/live' && req.method === 'GET') {
      const id = Number(url.searchParams.get('id'));
      try {
        const d = await liveStock(id);
        return d ? json(res, 200, { ...d, warehouses: cache.warehouses || [] }) : json(res, 404, { error: 'item tidak ditemukan' });
      } catch (e) {
        return json(res, 502, { error: 'Accurate tidak merespons: ' + String(e.message || e).slice(0, 150) });
      }
    }
    if (url.pathname === '/api/sync' && req.method === 'POST') {
      if (!sync.running) runSync();
      return json(res, 202, { started: true });
    }
    if (url.pathname === '/api/config') {
      if (req.method === 'GET') return json(res, 200, loadConfig());
      if (req.method === 'PUT') {
        const cfg = await readJsonBody(req);
        if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.brands) || !Array.isArray(cfg.tierNames)) return json(res, 400, { error: 'config tidak valid' });
        writeJson('config.json', cfg);
        return json(res, 200, { ok: true });
      }
    }
    if (url.pathname === '/api/manual-pl' && req.method === 'PUT') {
      const { id, price } = (await readJsonBody(req)) || {};
      if (!cache.items.some((i) => i.id === id)) return json(res, 404, { error: 'item tidak ditemukan' });
      if (price == null || price === '') delete manual[id];
      else if (Number.isFinite(Number(price)) && Number(price) > 0) manual[id] = Number(price);
      else return json(res, 400, { error: 'harga harus angka > 0' });
      writeJson('manual-pl.json', manual);
      return json(res, 200, { ok: true, manual: manual[id] ?? null });
    }
    if (url.pathname === '/api/template-pl-manual' && req.method === 'GET') {
      const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
      return send(res, 200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Template PL manual ${day}.xlsx"`,
        'Cache-Control': 'no-store',
      }, manualTemplateXlsx(products(), pricing()));
    }
    if (url.pathname === '/api/import-manual-pl' && req.method === 'POST') {
      const buf = await readBody(req, LIMIT_FILE);
      const k = inspectWorkbook(buf);
      if (k.plSheets.length) throw new HttpError(400, `File ini adalah "Harga PL + Disc" (sheet ${k.plSheets.join(', ')}). Unggah lewat Data ▾ Impor Excel PL, bukan Impor PL manual. Tidak ada yang diubah.`);
      if (parseSchneiderPriceList(buf)) throw new HttpError(400, 'File ini adalah Price List resmi Schneider. Unggah lewat Data ▾ Impor Excel PL. Tidak ada yang diubah.');
      const rows = parseSimpleTable(buf);
      if (!rows.length) throw new HttpError(400, 'Tidak ada baris dengan kolom Kode dan Harga PL yang terisi. Unduh templatenya di Data ▾ Unduh template PL manual.');
      const r = importManual(rows);
      return json(res, 200, { rows: rows.length, updated: r.updated, same: r.same, notFound: r.notFound.slice(0, 30), notFoundCount: r.notFound.length, ambiguous: r.ambiguous.slice(0, 30), ambiguousCount: r.ambiguous.length });
    }
    if (url.pathname === '/api/import-pl' && req.method === 'POST') {
      const buf = await readBody(req, LIMIT_FILE);
      const sp = parseSchneiderPriceList(buf);
      if (sp) {
        plx = { entries: sp.entries, importedAt: new Date().toISOString(), title: sp.title };
        rematch();
        writeJson('pl-extra.json', plx);
        return json(res, 200, { kind: 'extra', title: plx.title, count: plx.entries.length, matched: plx.matched, added: plx.added });
      }
      const { entries, report } = parseWorkbook(buf);
      // Pengaman: file yang tidak memuat harga PL satu pun (format lain, atau file PL manual yang salah menu)
      // ditolak, supaya daftar harga yang ada tidak terganti kosong.
      if (!entries.length) {
        const k = inspectWorkbook(buf);
        const sheets = k.sheets.slice(0, 6).join(', ') + (k.sheets.length > 6 ? ', …' : '');
        throw new HttpError(400, k.manualLike
          ? `File ini berformat PL manual (kolom Kode & Harga PL). Unggah lewat Data ▾ Impor PL manual, bukan Impor Excel PL. Harga yang ada tidak diubah.`
          : `File ini tidak berisi daftar harga PL yang dikenali (sheet: ${sheets}). Yang diterima: file "Harga PL + Disc" (sheet Schneider, FORT, Vinsa, …) atau Price List resmi Schneider. Harga yang ada tidak diubah.`);
      }
      if (pl.entries.length) writeJson('pl.previous.json', pl); // cadangan daftar sebelumnya, untuk jaga-jaga
      pl = { entries, report, importedAt: new Date().toISOString(), ambiguous: 0 };
      rematch();
      return json(res, 200, { count: entries.length, report, matched: Object.keys(matches).length, ambiguous: pl.ambiguous });
    }

    // statis
    if (isApi) return json(res, 404, { error: 'Tidak ditemukan' });
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const pub = path.join(ROOT, 'public');
    const full = path.join(pub, path.normalize(file));
    // hanya file di folder public, tanpa file tersembunyi (.xxx) dan tanpa keluar folder
    if (!full.startsWith(pub + path.sep) || /[\\/]\./.test(full.slice(pub.length)) || !MIME[path.extname(full)]) { res.writeHead(404); return res.end('Not found'); }
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
      // Selalu dicek ulang ke server (ETag), supaya pembaruan aplikasi langsung terlihat lewat Cloudflare.
      const etag = `"${st.mtimeMs.toString(36)}-${st.size.toString(36)}"`;
      // HTML tanpa ETag: isinya memuat nomor versi file lain (?v=), jadi selalu dikirim ulang
      const isHtml = path.extname(full) === '.html';
      const headers = { 'Content-Type': MIME[path.extname(full)], 'Cache-Control': isHtml ? 'no-store' : 'no-cache' };
      if (!isHtml) headers.ETag = etag;
      if (!isHtml && req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
      fs.readFile(full, (err2, buf) => {
        if (err2) { res.writeHead(404); return res.end('Not found'); }
        if (path.extname(full) === '.html') {
          // tambahkan ?v=<waktu ubah> ke file aplikasi: cache lama (Cloudflare/browser) tidak terpakai setelah pembaruan
          buf = Buffer.from(buf.toString('utf8').replace(/(src|href)="(pricing\.js|app\.js|quick\.js|login\.js|pwa\.js|style\.css)"/g, (m, attr, f) => {
            try { return `${attr}="${f}?v=${fs.statSync(path.join(ROOT, 'public', f)).mtimeMs.toString(36)}"`; } catch { return m; }
          }));
        }
        send(res, 200, headers, buf);
      });
    });
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    console.error('Error', req.method, req.url, e);
    json(res, 500, { error: String(e.message || e).slice(0, 200) });
  }
});
// batas waktu: koneksi yang mengirim header/isi terlalu lambat diputus (mencegah koneksi menggantung / slowloris)
server.headersTimeout = 20e3;
server.requestTimeout = 120e3;
server.keepAliveTimeout = 10e3;

const port = Number(env.PORT) || 3000;
server.listen(port, '127.0.0.1', async () => {
  console.log(`Retail - ATS berjalan di http://localhost:${port}`);
  try { await accurate.open(); } catch (e) { console.error('Koneksi Accurate:', e.message); }
  if (!cache.items.length || !cache.whSyncedAt) runSync(); // pertama kali / belum pernah tarik stok gudang
});
