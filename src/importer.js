// Membaca file Excel "Harga PL + Disc" -> daftar SKU + harga PL per brand
import XLSX from 'xlsx';

// Definisi tiap sheet: brand, kolom SKU dan kolom Harga PL (dicari dari teks header).
const SHEETS = [
  { match: /schneider/i, brand: 'schneider', sku: /^sku$/i, pl: /harga pl/i },
  { match: /^vinsa$/i, brand: 'vinsa', sku: /kode produk/i, pl: /harga pl/i, extra: /diameter/i },
  { match: /^supreme$/i, brand: 'supreme', sku: null, pl: /harga/i }, // tanpa SKU, tidak bisa dicocokkan
  // FORT: kolom "Kenaikan (%)" = koefisien per baris (kipas 20%, servo 10%, aksesori kabel 45–55%, dst.)
  { match: /^fort$/i, brand: 'fort', sku: /type|model/i, pl: /pl original/i, koef: /kenaikan/i },
  { match: /^broco$/i, brand: 'broco', sku: /kode produk/i, pl: /^harga/i },
  { match: /^uticon$/i, brand: 'uticon', sku: /kode produk/i, pl: /^harga/i },
  { match: /^legrand$/i, brand: 'legrand', sku: /kode referensi/i, pl: /^harga/i },
  { match: /^gae/i, brand: 'gae', sku: /kode produk/i, pl: /^harga/i },
];

const num = (v) => {
  if (typeof v === 'number') return v;
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

export function normalizeKey(s) {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Kenali jenis file yang diunggah, supaya menu impor yang salah bisa ditolak sebelum data lama tertimpa.
// plSheets   : sheet yang dikenali sebagai "Harga PL + Disc" (Schneider, FORT, Vinsa, ...)
// manualLike : sheet pertama berjudul kolom "Kode" + "Harga PL" (template PL manual)
export function inspectWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', sheetRows: 2 });
  const plSheets = wb.SheetNames.filter((n) => SHEETS.some((d) => d.match.test(n)));
  const first = wb.Sheets[wb.SheetNames[0]];
  const head = first ? (XLSX.utils.sheet_to_json(first, { header: 1, defval: null })[0] || []).map((x) => String(x ?? '').trim()) : [];
  const manualLike = !plSheets.includes(wb.SheetNames[0]) && head.some((h) => /kode|code|sku/i.test(h)) && head.some((h) => /\bpl\b|harga pl/i.test(h));
  return { sheets: wb.SheetNames, plSheets, manualLike };
}

// Tabel sederhana (CSV / Excel) berisi kolom kode & harga PL -> [{code, price}]
// Header dikenali dari teks ("Kode"/"SKU" dan "PL"/"Harga"); tanpa header dipakai kolom 1 dan 2.
export function parseSimpleTable(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null, raw: true });
  const head = (rows[0] || []).map((x) => String(x ?? '').trim());
  let cCode = head.findIndex((h) => /kode|code|sku/i.test(h));
  let cPrice = head.findIndex((h) => /\bpl\b|harga pl/i.test(h));
  if (cPrice < 0) cPrice = head.findIndex((h) => /harga|price/i.test(h));
  const hasHeader = cCode >= 0 && cPrice >= 0;
  if (!hasHeader) { cCode = 0; cPrice = 1; }
  const out = [];
  for (const r of rows.slice(hasHeader ? 1 : 0)) {
    const code = String(r[cCode] ?? '').trim();
    const price = num(r[cPrice]);
    if (code && price > 0) out.push({ code, price });
  }
  return out;
}

// Price list resmi Schneider Indonesia (mis. "Schneider Indonesia Price List 2025"):
// kolom MPG, Activity, Material Reference, Description, Price List. Dipakai sebagai PL TAMBAHAN:
// hanya mengisi item Schneider yang tidak punya harga di file "Harga PL + Disc".
// Mengembalikan null bila file bukan format ini.
export function parseSchneiderPriceList(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null });
    for (let h = 0; h < Math.min(rows.length, 10); h++) {
      const cells = (rows[h] || []).map((x) => String(x ?? '').trim());
      const cRef = cells.findIndex((c) => /material reference/i.test(c));
      const cPl = cells.findIndex((c) => /price list/i.test(c));
      if (cRef < 0 || cPl < 0) continue;
      const cDesc = cells.findIndex((c) => /description/i.test(c));
      const cAct = cells.findIndex((c) => /^activity$/i.test(c));
      const cMpg = cells.findIndex((c) => /^mpg$/i.test(c));
      const entries = [];
      for (const r of rows.slice(h + 1)) {
        const sku = String(r[cRef] ?? '').trim();
        const pl = num(r[cPl]);
        if (!sku || !(pl > 0)) continue;
        entries.push({
          brand: 'schneider', sku, pl,
          desc: cDesc >= 0 ? String(r[cDesc] ?? '').trim() : '',
          act: [cMpg >= 0 ? r[cMpg] : '', cAct >= 0 ? r[cAct] : ''].map((x) => String(x ?? '').trim()).filter(Boolean).join('/'),
        });
      }
      return { sheet: name, title: String(rows[h][cPl] ?? '').replace(/\s+/g, ' ').trim(), entries };
    }
  }
  return null;
}

export function parseWorkbook(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const entries = [];
  const report = [];
  for (const sheetName of wb.SheetNames) {
    const def = SHEETS.find((d) => d.match.test(sheetName));
    if (!def) {
      report.push({ sheet: sheetName, brand: null, rows: 0, note: 'sheet tidak dikenali, dilewati' });
      continue;
    }
    if (!def.sku) {
      report.push({ sheet: sheetName, brand: def.brand, rows: 0, note: 'tidak ada kolom SKU, harga tidak bisa dicocokkan ke item Accurate' });
      continue;
    }
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null });
    // cari baris header: baris pertama yang memuat kolom SKU dan kolom PL
    let h = -1, cSku = -1, cPl = -1, cExtra = -1, cKoef = -1;
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const cells = rows[i].map((x) => String(x ?? ''));
      const a = cells.findIndex((c) => def.sku.test(c.trim()));
      const b = cells.findIndex((c) => def.pl.test(c.trim()));
      if (a >= 0 && b >= 0) {
        h = i; cSku = a; cPl = b;
        if (def.extra) cExtra = cells.findIndex((c) => def.extra.test(c.trim()));
        if (def.koef) cKoef = cells.findIndex((c) => def.koef.test(c.trim()));
        break;
      }
    }
    if (h < 0) {
      report.push({ sheet: sheetName, brand: def.brand, rows: 0, note: 'header kolom tidak ditemukan' });
      continue;
    }
    let count = 0;
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i];
      let sku = String(r[cSku] ?? '').trim();
      const pl = num(r[cPl]);
      if (!sku || !(pl > 0)) continue;
      // Vinsa: kode produk "SC-10" + diameter 6 => item Accurate "SC10-6"
      if (def.brand === 'vinsa' && cExtra >= 0 && r[cExtra] != null) sku = `${sku.replace(/-/g, '')}-${r[cExtra]}`;
      const e = { brand: def.brand, sku, pl };
      // kenaikan ditulis sebagai pecahan (0,2 = 20%); angka > 1 dianggap sudah dalam persen
      const kRaw = cKoef >= 0 ? r[cKoef] : null;
      const k = kRaw == null || String(kRaw).trim() === '' ? null : num(kRaw); // sel kosong ≠ 0%
      if (k != null && k >= 0) e.koef = k <= 1 ? Math.round(k * 10000) / 100 : k;
      entries.push(e);
      count++;
    }
    report.push({ sheet: sheetName, brand: def.brand, rows: count });
  }
  return { entries, report };
}
