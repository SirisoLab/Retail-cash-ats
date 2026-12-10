// Mencocokkan SKU dari Excel ke item Accurate.
// Nama item Accurate umumnya "<BRAND> <SKU>, deskripsi" dan kode "<BRAND>-<SKU>",
// jadi SKU dicari sebagai potongan token utuh (1-5 token berurutan) di kode/nama item.
import { normalizeKey } from './importer.js';

// Awalan nama item Accurate -> brand (mis. "SE DOMF01102, MCB..." = Schneider)
const BRAND_PREFIX = {
  SE: 'schneider', SCHNEIDER: 'schneider', VINSA: 'vinsa', SUP: 'supreme', SUPREME: 'supreme',
  FORT: 'fort', BRO: 'broco', BROCO: 'broco', UTI: 'uticon', UTICON: 'uticon',
  LEG: 'legrand', LEGRAND: 'legrand', GAE: 'gae',
};

function candidates(text) {
  const toks = String(text ?? '').split(/[\s,;|()]+/).filter(Boolean);
  const out = new Set();
  for (let i = 0; i < toks.length; i++) {
    let joined = '';
    for (let n = 0; n < 5 && i + n < toks.length; n++) {
      joined += toks[i + n];
      const k = normalizeKey(joined);
      if (k.length >= 4) out.add(k);
    }
  }
  return out;
}

export function matchItems(items, plEntries) {
  // peta SKU ternormalisasi -> entri; SKU ganda dengan harga berbeda dianggap ambigu & dibuang
  const map = new Map();
  const ambiguous = new Set();
  for (const e of plEntries) {
    const k = normalizeKey(e.sku);
    if (k.length < 4) continue;
    const cur = map.get(k);
    if (cur && (cur.pl !== e.pl || cur.brand !== e.brand)) ambiguous.add(k);
    else map.set(k, e);
  }
  for (const k of ambiguous) map.delete(k);

  const result = {}; // itemId -> {brand, sku, pl}
  for (const it of items) {
    // Hanya cocokkan bila awalan nama item sama dengan brand sheet Excel.
    // Ini mencegah "22mm", "2000A", dll. di kolom model dianggap SKU.
    const itemBrand = brandFromName(it);
    if (!itemBrand) continue;
    const cand = new Set([...candidates(it.no), ...candidates(it.name)]);
    cand.add(normalizeKey(it.no));
    let best = null;
    for (const k of cand) {
      const e = map.get(k);
      if (e && e.brand === itemBrand && (!best || k.length > best.k.length)) best = { k, e };
    }
    if (best) {
      result[it.id] = { brand: best.e.brand, sku: best.e.sku, pl: best.e.pl };
      if (best.e.koef != null) result[it.id].koef = best.e.koef; // koefisien per baris dari Excel (FORT)
    }
  }
  return { matches: result, ambiguous: ambiguous.size };
}

// brand dari awalan nama item (untuk item tanpa harga PL di Excel)
export function brandFromName(item) {
  const first = String(item.name ?? '').trim().split(/[\s,-]+/)[0].toUpperCase();
  return BRAND_PREFIX[first] || null;
}
