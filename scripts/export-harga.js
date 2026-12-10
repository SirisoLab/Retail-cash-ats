// Ekspor semua produk + harga final ke Excel, dengan angka yang sama persis dengan aplikasi dan API.
//   npm run export-harga                 -> exports/Harga Retail ATS <tanggal>.xlsx
//   npm run export-harga -- <file.xlsx>  -> ke file tertentu
// Data diambil dari folder data/ (hasil tarik Accurate & impor PL terakhir). Server tidak perlu dimatikan.
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { ROOT, readJson } from '../src/store.js';
import { buildProducts, makePricing, priceRow, PPN_RATE } from '../src/catalog.js';

const cache = readJson('cache.json', { items: [] });
const matches = readJson('matches.json', {});
const manual = readJson('manual-pl.json', {});
const pl = readJson('pl.json', {});
if (!cache.items.length) { console.error('Belum ada data item. Jalankan server dan tarik dari Accurate dulu.'); process.exit(1); }

const P = makePricing();
const tiers = P.cfg.tierNames;
const rows = buildProducts(cache.items, matches, manual).map((it) => priceRow(it, P));
const SRC_PL = { pl: 'Excel PL', pl2: 'PL tambahan', manual: 'Manual' };
const SRC_KOEF = { produk: 'Khusus produk', kategori: 'Kategori', excel: 'Excel (Kenaikan)', brand: 'Brand' };
const sortKey = (r) => `${r.brandName}\u0000${r.code}`;
const byBrandCode = (a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0);

// ---- sheet Harga: produk yang punya harga PL ----
const head = ['Kode', 'Nama', 'Brand', 'Kategori', 'Kode PL', 'Stok', 'Nonaktif', 'PL dasar', 'Sumber PL', 'Koef %', 'Sumber koef',
  'PPN dikeluarkan %', 'PL+koef excl', 'PL+koef incl'];
for (const t of tiers) head.push(`Diskon ${t} %`, `${t} excl`, `${t} incl`);
const priced = rows.filter((r) => r.hasPrice).sort(byBrandCode);
const aoa = [head, ...priced.map((r) => {
  const row = [r.code, r.name, r.brandName, r.category || '', r.plCode || '', r.stock, r.suspended ? 'ya' : '', r.basePrice,
    SRC_PL[r.basePriceSource] || '', r.koef, SRC_KOEF[r.koefSource] || '', r.ppnDivisor, r.plKoef.exclPpn, r.plKoef.inclPpn];
  for (const t of r.tiers) row.push(t.discount, t.exclPpn, t.inclPpn);
  return row;
})];

// ---- sheet Tanpa harga ----
const unpriced = rows.filter((r) => !r.hasPrice && !r.suspended).sort(byBrandCode);
const aoa2 = [['Kode', 'Nama', 'Brand', 'Stok'], ...unpriced.map((r) => [r.code, r.name, r.brandName, r.stock])];

// ---- sheet Skema diskon ----
const disc = (sk) => tiers.map((_, i) => (sk?.disc?.[i] == null || sk.disc[i] === '' ? null : sk.disc[i]));
const aoa3 = [['Brand', 'Kategori', 'Koef %', 'PPN dikeluarkan %', 'Pembulatan', ...tiers.map((t) => `Diskon ${t} %`)]];
const ROUND = { 0: 'rupiah', 100: 'ratusan (ke atas)', 1000: 'ribuan (ke atas)' };
for (const b of P.cfg.brands) {
  aoa3.push([b.name, '(umum brand)', b.koef || 0, b.ppn || 0, ROUND[b.round || 0] || b.round, ...disc(b)]);
  for (const r of b.rules || []) aoa3.push([b.name, r.name, r.koef || 0, b.ppn || 0, ROUND[b.round || 0] || b.round, ...disc(r)]);
}

// ---- sheet Info ----
const t = (s) => (s ? new Date(s).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB' : '-');
const aoa4 = [
  ['Retail ATS: daftar harga'],
  ['Dibuat', t(new Date().toISOString())],
  ['Tarik item & stok Accurate terakhir', t(cache.syncedAt)],
  ['Impor Excel PL terakhir', t(pl.importedAt)],
  ['Produk dengan harga', priced.length],
  ['Produk aktif tanpa harga', unpriced.length],
  [],
  ['Rumus'],
  ['PL+koef', 'PL dasar × (1 + koef/100)'],
  ['excl', `(PL+koef) ÷ (1 + PPN dikeluarkan/100), lalu × (1 − diskon/100), dibulatkan sesuai pembulatan brand`],
  ['incl', `excl × ${1 + PPN_RATE / 100} (PPN ${PPN_RATE}%)`],
  ['Diskon kosong', 'tingkat itu tidak dipakai untuk produk tersebut'],
  ['Koef', 'urutan: khusus produk > kategori > kolom Kenaikan Excel (FORT) > brand'],
  ['Stok', 'stok tersedia semua gudang pada tarikan terakhir (bukan live)'],
];

// ---- tulis ----
function sheet(data, widths, moneyFrom) {
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = widths.map((w) => ({ wch: w }));
  if (data.length > 1) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: data.length - 1, c: data[0].length - 1 } }) };
  if (moneyFrom) {
    for (let r = 1; r < data.length; r++) for (const c of moneyFrom) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === 'n') cell.z = '#,##0';
    }
  }
  return ws;
}
const moneyCols = [5, 7, 12, 13, ...tiers.flatMap((_, i) => [15 + i * 3, 16 + i * 3])];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, sheet(aoa, [22, 60, 12, 30, 16, 8, 8, 12, 12, 7, 15, 9, 13, 13, ...tiers.flatMap(() => [9, 12, 12])], moneyCols), 'Harga');
XLSX.utils.book_append_sheet(wb, sheet(aoa2, [22, 70, 14, 8], [3]), 'Tanpa harga');
XLSX.utils.book_append_sheet(wb, sheet(aoa3, [12, 55, 8, 10, 18, ...tiers.map(() => 12)]), 'Skema diskon');
const info = XLSX.utils.aoa_to_sheet(aoa4);
info['!cols'] = [{ wch: 36 }, { wch: 90 }];
XLSX.utils.book_append_sheet(wb, info, 'Info');

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
const out = path.resolve(process.argv[2] || path.join(ROOT, 'exports', `Harga Retail ATS ${today}.xlsx`));
fs.mkdirSync(path.dirname(out), { recursive: true });
XLSX.writeFile(wb, out);
console.log(`${priced.length} produk berharga + ${unpriced.length} tanpa harga -> ${out}`);
