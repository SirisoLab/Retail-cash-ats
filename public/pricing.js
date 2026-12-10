// Rumus harga Retail ATS: SATU-SATUNYA tempat perhitungan harga.
// Dipakai browser (app.js / quick.js, lewat window.ATSPricing) dan server (API harga /api/v1, dimuat dengan node:vm),
// jadi angka di aplikasi dan di API selalu sama. Jangan pakai import/export di file ini (harus jalan sebagai <script> biasa).
(function (root) {
  'use strict';
  const normKey = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const splitList = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

  function roundUp(x, step) {
    x = Math.round(x * 1e6) / 1e6; // buang noise floating point
    return step > 0 ? Math.ceil(x / step) * step : Math.round(x);
  }

  function itemCodes(it) {
    // "SE DOMF01102, MCB..." / "SE- C100N320FM, ..." -> kode setelah awalan brand; juga dari kode item "SE-DOMF01102"
    const out = [];
    const m = String(it.name ?? '').match(/^\s*[A-Za-z]+[\s-]+([^,\s]+)/);
    if (m) out.push(normKey(m[1]));
    out.push(normKey(String(it.no ?? '').replace(/^[A-Za-z]+-/, '')));
    return out.filter(Boolean);
  }

  // getConfig() -> config aktif; getBrand(id) -> objek brand. Panggil reset() setiap aturan/config berubah.
  function createPricer(getConfig, getBrand) {
    const ruleCache = new Map();
    const ruleSets = new Map();

    function reset() { ruleCache.clear(); ruleSets.clear(); }

    function compiledRules(brand) {
      let set = ruleSets.get(brand.id);
      if (!set) {
        set = brand.rules.map((r) => ({
          r,
          pf: splitList(r.prefixes).map(normKey).filter(Boolean),
          wd: splitList(r.words).map((w) => w.toUpperCase()),
        }));
        ruleSets.set(brand.id, set);
      }
      return set;
    }

    // Aturan per lini (kategori): awalan kode (prioritas) atau kata di nama. Awalan/kata terpanjang menang.
    function ruleFor(it) {
      const b = getBrand(it.brand);
      if (!b?.rules?.length) return null;
      if (ruleCache.has(it.id)) return ruleCache.get(it.id);
      const codes = itemCodes(it);
      const pick = (text) => {
        let best = null, bestScore = 0;
        for (const { r, pf, wd } of compiledRules(b)) {
          let s = 0;
          for (const p of pf) if (p.length + 1000 > s && codes.some((c) => c.startsWith(p))) s = 1000 + p.length;
          if (!s) for (const w of wd) if (w.length > s && text.includes(w)) s = w.length;
          if (s > bestScore) { bestScore = s; best = r; }
        }
        return best;
      };
      // nama item Accurate dulu; bila tidak ada aturan yang cocok, coba deskripsi dari price list
      const best = pick(' ' + String(it.name ?? '').toUpperCase() + ' ') || (it.desc ? pick(' ' + String(it.desc).toUpperCase() + ' ') : null);
      ruleCache.set(it.id, best);
      return best;
    }

    // Koefisien: khusus produk ini > kategori (aturan lini) > kolom "Kenaikan" di Excel (FORT) > angka brand
    function koefOf(it, rule, b) {
      const own = getConfig().itemKoef?.[it.id];
      if (own != null) return { koef: own, koefSrc: 'produk' };
      if (rule) return { koef: rule.koef || 0, koefSrc: 'kategori' };
      if (it.plKoef != null) return { koef: it.plKoef, koefSrc: 'excel' };
      return { koef: b?.koef || 0, koefSrc: 'brand' };
    }

    function priceOf(it) {
      const config = getConfig();
      const b = getBrand(it.brand) || getBrand('umum');
      const rule = ruleFor(it);
      const base = it.manual ?? it.pl ?? null; // manual > Excel PL (harga jual Accurate tidak dipakai)
      const sk = rule || b; // diskon dari aturan lini (kategori) bila ada, PPN & pembulatan dari brand
      const { koef, koefSrc } = koefOf(it, rule, b);
      const info = { koef, koefSrc, ppn: b?.ppn || 0, disc: config.tierNames.map((_, i) => (sk?.disc?.[i] == null || sk.disc[i] === '' ? null : sk.disc[i])) };
      if (!base) return { base: null, src: null, plk: null, tiers: config.tierNames.map(() => null), rule, ...info };
      const plk = base * (1 + koef / 100);
      const net = plk / (1 + (b?.ppn || 0) / 100);
      const tiers = config.tierNames.map((_, i) => {
        const d = sk?.disc?.[i];
        return d == null || d === '' ? null : roundUp(net * (1 - d / 100), b.round || 0);
      });
      return { base, src: it.manual != null ? 'manual' : 'excel', plk: Math.round(plk), tiers, rule, ...info };
    }

    return { reset, ruleFor, koefOf, priceOf };
  }

  root.ATSPricing = { createPricer, roundUp, normKey, splitList, itemCodes };
})(globalThis);
