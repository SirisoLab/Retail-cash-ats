// Retail - ATS: server lokal. Jalankan: node server.js  -> http://localhost:3000
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { AccurateClient } from './src/accurate.js';
import { ROOT, readJson, writeJson, loadConfig } from './src/store.js';
import { parseWorkbook, parseSimpleTable, normalizeKey } from './src/importer.js';
import { matchItems, brandFromName } from './src/matcher.js';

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

// ---- state ----
let cache = readJson('cache.json', { items: [], syncedAt: null });
let pl = readJson('pl.json', { entries: [], importedAt: null, report: [], ambiguous: 0 });
let matches = readJson('matches.json', {});
let manual = readJson('manual-pl.json', {}); // itemId -> harga PL yang diisi manual (prioritas tertinggi)
const sync = { running: false, phase: null, done: 0, total: 0, error: null };

function rematch() {
  const r = matchItems(cache.items, pl.entries);
  matches = r.matches;
  pl.ambiguous = r.ambiguous;
  writeJson('matches.json', matches);
  writeJson('pl.json', pl);
}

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
const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

function products() {
  return cache.items.map((it) => {
    const m = matches[it.id];
    return {
      id: it.id, no: it.no, name: it.name, type: it.type, stock: it.stock, price: it.price,
      suspended: it.suspended,
      brand: m?.brand || brandFromName(it) || 'umum',
      sku: m?.sku || null,
      pl: m?.pl || null,
      manual: manual[it.id] ?? null,
      wh: it.wh || null,
    };
  });
}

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

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/status') {
      return json(res, 200, {
        sync, syncedAt: cache.syncedAt, total: cache.items.length,
        pl: { importedAt: pl.importedAt, count: pl.entries.length, report: pl.report, ambiguous: pl.ambiguous, matched: Object.keys(matches).length },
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
        const cfg = JSON.parse((await readBody(req)).toString('utf8'));
        if (!Array.isArray(cfg.brands) || !Array.isArray(cfg.tierNames)) return json(res, 400, { error: 'config tidak valid' });
        writeJson('config.json', cfg);
        return json(res, 200, { ok: true });
      }
    }
    if (url.pathname === '/api/manual-pl' && req.method === 'PUT') {
      const { id, price } = JSON.parse((await readBody(req)).toString('utf8'));
      if (!cache.items.some((i) => i.id === id)) return json(res, 404, { error: 'item tidak ditemukan' });
      if (price == null || price === '') delete manual[id];
      else if (Number.isFinite(Number(price)) && Number(price) > 0) manual[id] = Number(price);
      else return json(res, 400, { error: 'harga harus angka > 0' });
      writeJson('manual-pl.json', manual);
      return json(res, 200, { ok: true, manual: manual[id] ?? null });
    }
    if (url.pathname === '/api/import-manual-pl' && req.method === 'POST') {
      const rows = parseSimpleTable(await readBody(req));
      const r = importManual(rows);
      return json(res, 200, { rows: rows.length, updated: r.updated, same: r.same, notFound: r.notFound.slice(0, 30), notFoundCount: r.notFound.length, ambiguous: r.ambiguous.slice(0, 30), ambiguousCount: r.ambiguous.length });
    }
    if (url.pathname === '/api/import-pl' && req.method === 'POST') {
      const { entries, report } = parseWorkbook(await readBody(req));
      pl = { entries, report, importedAt: new Date().toISOString(), ambiguous: 0 };
      rematch();
      return json(res, 200, { count: entries.length, report, matched: Object.keys(matches).length, ambiguous: pl.ambiguous });
    }

    // statis
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const full = path.join(ROOT, 'public', path.normalize(file));
    if (!full.startsWith(path.join(ROOT, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (e) {
    json(res, 500, { error: String(e.message || e) });
  }
});

const port = Number(env.PORT) || 3000;
server.listen(port, '127.0.0.1', async () => {
  console.log(`Retail - ATS berjalan di http://localhost:${port}`);
  try { await accurate.open(); } catch (e) { console.error('Koneksi Accurate:', e.message); }
  if (!cache.items.length || !cache.whSyncedAt) runSync(); // pertama kali / belum pernah tarik stok gudang
});
