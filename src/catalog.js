// Daftar produk + harga final, dipakai bersama oleh server (aplikasi & API /api/v1) dan scripts/export-harga.js.
// Rumus harganya sendiri ada di public/pricing.js (file yang sama dengan yang dipakai browser), dimuat di sini dengan node:vm.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import XLSX from 'xlsx';
import { ROOT, loadConfig } from './store.js';
import { brandFromName } from './matcher.js';

export const PPN_RATE = 11; // harga "incl" = excl × 1,11 (sama dengan tombol Incl. PPN di aplikasi)

const ctx = {};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'pricing.js'), 'utf8'), ctx, { filename: 'public/pricing.js' });
export const { createPricer } = ctx.ATSPricing;

// Gabungkan item Accurate dengan hasil pencocokan price list dan PL manual (bentuk yang sama dengan /api/products).
export function buildProducts(items, matches, manual) {
  return items.map((it) => {
    const m = matches[it.id];
    return {
      id: it.id, no: it.no, name: it.name, type: it.type, stock: it.stock, price: it.price,
      suspended: it.suspended,
      brand: m?.brand || brandFromName(it) || 'umum',
      sku: m?.sku || null,
      pl: m?.pl || null,
      plSrc: m ? (m.src === 'pl2' ? 'pl2' : 'excel') : null,
      plKoef: m && m.src !== 'pl2' && m.koef != null ? m.koef : null, // koef per baris dari Excel (FORT)
      desc: m?.desc || null,
      manual: manual[it.id] ?? null,
      wh: it.wh || null,
    };
  });
}

// Config + pricer siap pakai (config dibaca dari data/config.json).
export function makePricing(cfg = loadConfig()) {
  if (!cfg.itemKoef || typeof cfg.itemKoef !== 'object') cfg.itemKoef = {};
  const brands = new Map(cfg.brands.map((b) => [b.id, b]));
  return { cfg, brands, pricer: createPricer(() => cfg, (id) => brands.get(id)) };
}

// Satu baris harga final untuk satu produk (bentuk respons API /api/v1/prices).
export function priceRow(it, P) {
  const p = P.pricer.priceOf(it);
  const b = P.brands.get(it.brand) || P.brands.get('umum');
  const incl = (v) => (v == null ? null : Math.round(v * (1 + PPN_RATE / 100)));
  const plkExcl = p.plk != null ? Math.round(p.plk / (1 + (p.ppn || 0) / 100)) : null;
  return {
    id: it.id, code: it.no, name: it.name,
    brand: it.brand, brandName: b?.name || it.brand,
    category: p.rule?.name || null,
    plCode: it.sku,
    stock: it.stock, suspended: !!it.suspended,
    hasPrice: p.base != null,
    basePrice: p.base,
    basePriceSource: p.base == null ? null : it.manual != null ? 'manual' : it.plSrc === 'pl2' ? 'pl2' : 'pl',
    koef: p.koef, koefSource: p.koefSrc,
    ppnDivisor: p.ppn || 0,
    plKoef: { exclPpn: plkExcl, inclPpn: incl(plkExcl) },
    tiers: P.cfg.tierNames.map((name, i) => ({ name, discount: p.disc[i], exclPpn: p.tiers[i], inclPpn: incl(p.tiers[i]) })),
  };
}

// Template impor PL manual (Data ▾ Impor PL manual). Sheet pertama dibaca oleh parseSimpleTable:
// kolom "Kode" (header pertama yang memuat kode/code/sku) dan "Harga PL" (header pertama yang memuat PL).
// Kolom lain hanya informasi dan diabaikan saat impor; baris dengan Harga PL kosong dilewati.
// Isi: semua item aktif, yang belum punya harga PL di atas.
export function manualTemplateXlsx(products, P) {
  const list = products.filter((x) => !x.suspended).map((x) => {
    const b = P.brands.get(x.brand) || P.brands.get('umum');
    const base = x.manual ?? x.pl ?? null;
    const src = base == null ? '' : x.manual != null ? 'manual' : x.plSrc === 'pl2' ? 'PL tambahan' : 'Excel PL';
    return [x.no, x.name, b?.name || x.brand, null, base, src, x.stock];
  });
  list.sort((a, b) => (a[4] == null ? 0 : 1) - (b[4] == null ? 0 : 1) || String(a[2]).localeCompare(String(b[2])) || String(a[0]).localeCompare(String(b[0])));
  const head = ['Kode', 'Nama', 'Brand', 'Harga PL', 'PL sekarang (info)', 'Sumber PL sekarang', 'Stok'];
  const ws = XLSX.utils.aoa_to_sheet([head, ...list]);
  ws['!cols'] = [22, 70, 14, 14, 16, 18, 8].map((wch) => ({ wch }));
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: list.length, c: head.length - 1 } }) };
  for (let r = 1; r <= list.length; r++) {
    const c = ws[XLSX.utils.encode_cell({ r, c: 4 })];
    if (c && c.t === 'n') c.z = '#,##0';
  }
  const help = XLSX.utils.aoa_to_sheet([
    ['Cara mengisi template PL manual'],
    [],
    ['1', 'Isi kolom "Harga PL" (kolom D) dengan harga PL dasar, sebelum koefisien dan diskon. Angka saja, tanpa "Rp" dan titik.'],
    ['2', 'Baris yang kolom Harga PL-nya kosong dilewati, jadi cukup isi produk yang mau diberi / diubah harganya. Baris lain boleh dihapus.'],
    ['3', 'Jangan ubah judul kolom dan isi kolom Kode. Kolom Nama, Brand, PL sekarang, Sumber, dan Stok hanya informasi.'],
    ['4', 'Simpan, lalu di aplikasi: Data ▾ Impor PL manual… dan pilih file ini (.xlsx atau .csv).'],
    [],
    ['Catatan'],
    ['', 'Harga PL manual mengalahkan harga dari Excel PL dan PL tambahan untuk produk itu.'],
    ['', 'Produk yang belum punya harga ada di bagian atas sheet "Isi harga" (kolom "PL sekarang" kosong).'],
    ['', 'Harga yang sama dengan harga otomatis dari Excel PL tidak disimpan sebagai manual.'],
    ['', 'Menghapus harga manual satu produk: kosongkan di kolom "Harga PL (dasar)" pada tabel aplikasi.'],
  ]);
  help['!cols'] = [{ wch: 8 }, { wch: 110 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Isi harga');
  XLSX.utils.book_append_sheet(wb, help, 'Petunjuk');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
