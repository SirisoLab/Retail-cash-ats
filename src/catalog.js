// Daftar produk + harga final, dipakai bersama oleh server (aplikasi & API /api/v1) dan scripts/export-harga.js.
// Rumus harganya sendiri ada di public/pricing.js (file yang sama dengan yang dipakai browser), dimuat di sini dengan node:vm.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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
