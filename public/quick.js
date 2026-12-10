// Retail - ATS: layar "Cek cepat" — cari produk, lihat stok per gudang & semua harga diskon dalam satu layar.
// Memakai fungsi/variabel global dari app.js (products, priceOf, config, warehouses, brandTag, fmt, rp, esc, pref, toast).
(() => {
  const Q = {
    index: [], results: [], selId: pref.get('quickSel', null), qty: 1, qtyRaw: '1', recent: pref.get('quickRecent', []), live: new Map(),
    ppnIncl: pref.get('quickPpn', false), cdisc: String(pref.get('quickCustom', '') ?? ''),
  };
  const nk = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const MAX = 80;

  // ---------- mode tampilan ----------
  function setMode(m) {
    document.querySelector('.app').dataset.mode = m;
    document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    pref.set('mode', m);
    if (m === 'quick') { setTimeout(() => $('kq').focus(), 0); if (Q.index.length) render(); }
    else if (config) renderTable(false);
  }
  document.querySelectorAll('.mode').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));

  // ---------- indeks pencarian ----------
  window.quickOnLoad = (r) => {
    Q.index = products.filter((it) => !it.suspended && it.type !== 'Jasa').map((it) => {
      const hay = `${it.no} ${it.name} ${it.sku || ''}`.toLowerCase();
      return { it, hay, compact: nk(hay), code: nk(it.no), code2: nk(String(it.no).replace(/^[A-Za-z]+-\s*/, '')) };
    });
    Q.byId = new Map(products.map((it) => [it.id, it]));
    const used = new Set(products.map((p) => p.brand));
    const curB = $('kBrand').value, curW = $('kWh').value || String(pref.get('quickWh', ''));
    $('kBrand').innerHTML = '<option value="">Semua brand</option>' +
      config.brands.filter((b) => used.has(b.id)).map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    $('kBrand').value = curB;
    $('kWh').innerHTML = '<option value="">Semua gudang</option>' +
      (r.warehouses || []).map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
    $('kWh').value = warehouses.has(Number(curW)) ? curW : '';
  };

  const whStock = (it, w) => {
    if (!w) return it.stock;
    const e = it.wh?.find(([id]) => String(id) === w);
    return e ? e[1] : 0;
  };

  function search() {
    const raw = $('kq').value.trim();
    const brand = $('kBrand').value, w = $('kWh').value, onlyStock = $('kStock').checked;
    if (!raw) {
      // tanpa kata kunci: tampilkan yang terakhir dilihat
      Q.results = Q.recent.map((id) => Q.byId?.get(id)).filter(Boolean)
        .filter((it) => (!brand || it.brand === brand) && (!onlyStock || whStock(it, w) > 0));
      Q.mode = 'recent';
      return;
    }
    Q.mode = 'search';
    const toks = raw.toLowerCase().split(/\s+/).filter(Boolean).map((t) => [t, nk(t)]);
    const qn = nk(raw);
    const out = [];
    for (const e of Q.index) {
      const it = e.it;
      if (brand && it.brand !== brand) continue;
      if (onlyStock && !(whStock(it, w) > 0)) continue;
      if (!toks.every(([t, n]) => e.hay.includes(t) || (n && e.compact.includes(n)))) continue;
      const rank = e.code === qn || e.code2 === qn ? 0 : e.code2.startsWith(qn) || e.code.startsWith(qn) ? 1 : e.code.includes(qn) ? 2 : 3;
      out.push({ it, rank, stock: whStock(it, w), priced: (it.manual ?? it.pl) != null });
    }
    out.sort((a, b) => a.rank - b.rank || (b.stock > 0) - (a.stock > 0) || b.priced - a.priced || String(a.it.no).localeCompare(String(b.it.no), 'id', { numeric: true }));
    Q.total = out.length;
    Q.results = out.slice(0, MAX).map((x) => x.it);
  }

  // harga utama di daftar: tingkat diskon pertama yang dipakai, kalau tidak ada PL+koef
  function mainPrice(p) {
    const i = p.tiers.findIndex((v) => v != null);
    return i >= 0 ? { v: incl(p.tiers[i]), lbl: config.tierNames[i] }
      : { v: incl(p.plk != null ? Math.round(p.plk / (1 + (p.ppn || 0) / 100)) : null), lbl: 'PL' };
  }

  function renderList() {
    const w = $('kWh').value;
    const list = $('kList');
    if (!Q.results.length) {
      list.innerHTML = `<div class="q-empty">${Q.mode === 'recent'
        ? '<b>Mulai ketik untuk mencari</b><span>Cari dengan kode (mis. <code>LC1D09</code>), sebagian nama (<code>mcb 16a</code>), atau scan barcode. Produk yang pernah dibuka akan muncul di sini.</span>'
        : '<b>Tidak ditemukan</b><span>Coba kata lain, hapus filter brand / "Hanya ada stok", atau periksa ejaan kode.</span>'}</div>`;
      $('kCount').textContent = '';
      return;
    }
    if (!Q.results.some((it) => it.id === Q.selId)) Q.selId = Q.results[0].id;
    $('kCount').textContent = Q.mode === 'recent' ? 'Terakhir dilihat'
      : Q.total > MAX ? `${MAX} teratas dari ${fmt.format(Q.total)}` : `${fmt.format(Q.total)} hasil`;
    list.innerHTML = Q.results.map((it) => {
      const p = priceOf(it), mp = mainPrice(p), s = whStock(it, w);
      return `<button class="q-row${it.id === Q.selId ? ' sel' : ''}" data-id="${it.id}" role="option" aria-selected="${it.id === Q.selId}">
        ${brandTag(it.brand).replace('class="brand"', 'class="brand only"')}
        <span class="q-main"><span class="q-code">${esc(it.no)}</span><span class="q-name">${esc(it.name)}</span></span>
        <span class="q-side"><span class="stk ${s > 0 ? 'in' : 'out'}">${s > 0 ? fmt.format(s) : 'Habis'}</span>
        <span class="q-price">${mp.v != null ? rp(mp.v) : '<i>belum ada harga</i>'}</span></span>
      </button>`;
    }).join('');
    list.querySelector('.q-row.sel')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- harga per tampilan (excl / incl PPN 11%) ----------
  // Harga diskon dari priceOf() sudah tanpa PPN (PL dibagi PPN brand bila PL-nya termasuk PPN).
  // "PL + koefisien" ikut dibuat tanpa PPN supaya semua angka sebanding; Incl = × 1,11.
  const PPN = 11;
  const incl = (v) => (v == null ? null : Q.ppnIncl ? Math.round(v * (1 + PPN / 100)) : v);
  const ppnLbl = () => (Q.ppnIncl ? `incl. PPN ${PPN}%` : 'excl. PPN');
  const customPct = () => {
    const d = Number(String(Q.cdisc).replace(',', '.'));
    return String(Q.cdisc).trim() !== '' && Number.isFinite(d) && d >= 0 && d <= 100 ? d : null;
  };
  // daftar harga yang ditampilkan: 0 = PL + koef, 1..n = tingkat diskon, terakhir = diskon custom
  function priceList(it, p) {
    const b = brandMap.get(it.brand) || brandMap.get('umum');
    const net = p.plk != null ? p.plk / (1 + (p.ppn || 0) / 100) : null; // PL + koef tanpa PPN
    const cd = customPct();
    return [{ lbl: 'PL + koefisien', sub: `+${fmt.format(p.koef ?? 0)}% dari PL dasar`, v: incl(net != null ? Math.round(net) : null), cls: 'pl' }]
      .concat(config.tierNames.map((n, i) => ({ lbl: n, sub: p.disc?.[i] != null ? `diskon ${fmt.format(p.disc[i])}%` : 'tidak dipakai', v: incl(p.tiers[i]) })))
      .concat([{ lbl: 'Diskon custom', sub: cd != null ? `diskon ${fmt.format(cd)}%` : 'isi persen diskon', cls: 'custom',
        v: incl(net != null && cd != null ? roundUp(net * (1 - cd / 100), b.round || 0) : null) }]);
  }

  // ---------- ubah koefisien dari panel produk ----------
  // Perubahan berlaku untuk satu kategori sekaligus (aturan lini), atau hanya produk ini.
  // Produk yang belum punya kategori bisa langsung dibuatkan kategori dari kata di namanya (mis. "AC AXIAL BLOWER FAN").
  const KOEF_SRC = { produk: 'khusus produk ini', kategori: 'kategori', excel: 'dari kolom Kenaikan di Excel PL', brand: 'skema umum brand' };
  function suggestKw(it) {
    const rest = String(it.name ?? '').replace(/^\s*[A-Za-z]+[\s-]+[^,\s]+[,\s]*/, ''); // buang "FORT XF1222ABH,"
    const stop = new Set(['SIZE', 'FOR', 'WITH', 'TYPE', 'UNTUK', 'DAN', 'X', '-', '/']);
    const out = [];
    for (const w of rest.toUpperCase().split(/[\s,]+/)) {
      if (!w || /\d/.test(w) || stop.has(w)) { if (out.length) break; continue; }
      out.push(w);
      if (out.length === 4) break;
    }
    return out.join(' ');
  }
  const kwList = (kw) => String(kw ?? '').split(',').map((s) => s.trim().toUpperCase()).filter((w) => w.length >= 3);
  function kwMatches(b, kw) {
    const words = kwList(kw);
    if (!words.length) return [];
    return products.filter((x) => x.brand === b.id && words.some((w) =>
      (' ' + String(x.name ?? '').toUpperCase() + ' ').includes(w) || String(x.desc ?? '').toUpperCase().includes(w)));
  }
  const kwInfo = (b, kw) => {
    const m = kwMatches(b, kw);
    return { n: m.length, ex: m.length ? `Contoh: ${m.slice(0, 4).map((x) => x.no).join(', ')}${m.length > 4 ? ', …' : ''}` : 'Belum ada produk yang cocok.' };
  };
  function koefLine(it, p) {
    const b = brandMap.get(it.brand) || brandMap.get('umum');
    const src = p.koefSrc === 'kategori' ? `kategori ${esc(p.rule.name)}` : p.koefSrc === 'brand' ? `skema umum ${esc(b.name)}` : KOEF_SRC[p.koefSrc];
    return `<div class="d-koef">Koefisien <b>${fmt.format(p.koef ?? 0)}%</b> <span>· ${src}</span>
      ${Q.koefEdit === it.id ? '' : '<button type="button" class="linkbtn" data-koefedit>Ubah</button>'}</div>`;
  }
  function koefBox(it, p) {
    const b = brandMap.get(it.brand) || brandMap.get('umum');
    const rule = p.rule, scope = Q.kScope;
    const opts = [];
    if (rule) opts.push(['cat', `Semua produk kategori <b>${esc(rule.name)}</b> · ${fmt.format(ruleCounts(b).counts.get(rule.id) || 0)} produk`]);
    else {
      const ki = kwInfo(b, Q.kKw);
      opts.push(['new', `Buat kategori ${esc(b.name)}: semua produk yang namanya memuat
        <input id="kKw" type="text" autocomplete="off" spellcheck="false" value="${esc(Q.kKw ?? '')}" aria-label="Kata di nama produk">
        · <b id="kKwN">${fmt.format(ki.n)} produk</b><small id="kKwEx">${esc(ki.ex)}</small>`]);
    }
    opts.push(['item', 'Hanya produk ini']);
    return `<div class="koefbox">
      <label class="kb-in">Koefisien baru <input id="kKoef" type="text" inputmode="decimal" autocomplete="off" value="${esc(Q.kVal ?? '')}"><span>%</span></label>
      <div class="kb-opts">${opts.map(([v, h]) => `<label class="kb-opt"><input type="radio" name="kScope" value="${v}" ${scope === v ? 'checked' : ''}><span>${h}</span></label>`).join('')}</div>
      <div class="kb-btns"><button type="button" class="btn sm primary" data-koefsave>Simpan</button><button type="button" class="btn sm" data-koefcancel>Batal</button>
        ${config.itemKoef?.[it.id] != null ? '<button type="button" class="linkbtn" data-koefreset>Hapus koef khusus produk ini</button>' : ''}</div>
    </div>`;
  }
  function openKoef(it) {
    const p = priceOf(it);
    Q.koefEdit = it.id;
    Q.kVal = String(p.koef ?? 0);
    Q.kKw = suggestKw(it);
    Q.kScope = p.rule ? 'cat' : 'new';
    renderDetail();
    const el = $('kKoef'); if (el) { el.focus(); el.select(); }
  }
  function closeKoef() { Q.koefEdit = null; Q.kVal = Q.kKw = Q.kScope = undefined; }
  function afterKoefChange(msg) {
    resetRules();
    scheduleSave();
    closeKoef();
    renderRules(); renderLineFilter(); renderTable(true); // tampilan Daftar harga & panel aturan ikut berubah
    renderList(); renderDetail();
    toast(msg, false, 7000);
  }
  function saveKoef(it) {
    const raw = String(Q.kVal ?? '').trim(), v = Number(raw.replace(',', '.'));
    if (!raw || !Number.isFinite(v) || v < 0 || v > 1000) return toast('Isi koefisien dalam persen, mis. 20', true);
    const b = brandMap.get(it.brand) || brandMap.get('umum');
    const p = priceOf(it);
    if (Q.kScope === 'item') {
      config.itemKoef[it.id] = v;
      return afterKoefChange(`Koefisien ${it.no} → ${fmt.format(v)}% (khusus produk ini).`);
    }
    delete config.itemKoef[it.id]; // produk ini ikut kategorinya
    if (Q.kScope === 'cat' && p.rule) {
      p.rule.koef = v;
      resetRules();
      const n = ruleCounts(b).counts.get(p.rule.id) || 0;
      return afterKoefChange(`Koefisien kategori ${p.rule.name} → ${fmt.format(v)}% untuk ${fmt.format(n)} produk ${b.name}.`);
    }
    const words = kwList(Q.kKw);
    if (!words.length) return toast('Isi kata di nama produk (minimal 3 huruf), mis. AC AXIAL BLOWER FAN', true);
    b.rules ||= [];
    const r = { id: 'r' + Date.now(), name: words.join(' / '), koef: v, disc: [...b.disc], prefixes: '', words: words.join(','), check: false };
    b.rules.push(r);
    resetRules();
    if (ruleFor(it) !== r) {
      b.rules.pop(); resetRules();
      return toast(`Kata "${words.join(', ')}" tidak ada di nama produk ini. Pakai kata yang tertulis di namanya.`, true);
    }
    const n = ruleCounts(b).counts.get(r.id) || 0;
    afterKoefChange(`Kategori baru "${r.name}" dibuat: koefisien ${fmt.format(v)}% untuk ${fmt.format(n)} produk ${b.name}.\n` +
      `Diskonnya mengikuti ${b.name}. Nama, kata, dan diskon kategori bisa diubah di Koefisien & Diskon → Aturan per lini.`);
  }

  const totHtml = (v) => (v != null && Q.qty > 1 ? `× ${fmt.format(Q.qty)} = <b>${rp(v * Q.qty)}</b>` : '');
  function priceTiles(it, p) {
    return priceList(it, p).map((t, i) => `<div class="tile ${t.cls || ''}${t.v == null ? ' off' : ''}" data-k="${i}">
        <div class="t-top"><span class="t-lbl">${esc(t.lbl)}</span><kbd>${i + 1}</kbd></div>
        ${t.cls === 'custom' ? `<label class="cdisc"><input id="kCustom" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(Q.cdisc)}" aria-label="Persen diskon custom"><span>%</span></label>` : ''}
        <div class="t-val">${t.v != null ? rp(t.v) : '–'}</div>
        <div class="t-sub">${esc(t.sub)}</div>
        <div class="t-tot">${totHtml(t.v)}</div>
        <button class="t-copy" data-copy="${i}" title="Salin harga"${t.v == null ? ' hidden' : ''}>Salin</button>
      </div>`).join('');
  }
  // perbarui angka di kartu harga tanpa menggambar ulang (kolom yang sedang diketik tidak kehilangan fokus)
  function refreshTiles() {
    const it = Q.byId?.get(Q.selId); if (!it) return;
    const list = priceList(it, priceOf(it));
    document.querySelectorAll('#kDetail .tile').forEach((el) => {
      const t = list[Number(el.dataset.k)]; if (!t) return;
      el.classList.toggle('off', t.v == null);
      el.querySelector('.t-val').textContent = t.v != null ? rp(t.v) : '–';
      el.querySelector('.t-sub').textContent = t.sub;
      el.querySelector('.t-tot').innerHTML = totHtml(t.v);
      el.querySelector('.t-copy').hidden = t.v == null;
    });
    const pl = $('kPpnLbl'); if (pl) pl.textContent = ppnLbl();
    document.querySelectorAll('#kDetail .ppnseg button').forEach((b) => b.classList.toggle('on', (b.dataset.ppn === 'in') === Q.ppnIncl));
  }

  function renderDetail() {
    const box = $('kDetail');
    const it = Q.byId?.get(Q.selId);
    if (!it || !Q.results.some((x) => x.id === it.id)) {
      box.innerHTML = `<div class="d-empty"><div class="d-ill">⚡</div><b>Cek stok & harga dalam hitungan detik</b>
        <span>Ketik kode atau nama produk di kotak pencarian. Stok di tiap gudang dan semua harga diskon langsung muncul di sini.</span></div>`;
      return;
    }
    scheduleLive(it.id);
    const lv = Q.live.get(it.id);
    const liveLine = !lv ? '<div class="live wait"><i></i>Menunggu cek stok live…</div>'
      : lv.state === 'loading' ? '<div class="live wait"><i></i>Mengambil stok terbaru dari Accurate…</div>'
      : lv.state === 'ok' ? `<div class="live ok"><i></i>Live dari Accurate · ${lv.time}</div>`
      : `<div class="live err"><i></i>Gagal cek live: menampilkan data tarikan terakhir. <button class="linkbtn" data-relive="${it.id}">Coba lagi</button></div>`;
    const p = priceOf(it);
    const rule = p.rule;
    const srcLbl = p.src === 'manual' ? 'diisi manual' : p.src === 'excel' ? `dari ${it.plSrc === 'pl2' ? 'Price List Schneider' : 'Excel PL'}${it.sku ? ' (SKU ' + esc(it.sku) + ')' : ''}` : '';
    const whs = (it.wh || []).filter(([id]) => warehouses.has(id)).sort((a, b) => b[1] - a[1]);
    const maxQ = Math.max(1, ...whs.map(([, q]) => q));
    const selW = $('kWh').value;
    // simpan fokus & posisi kursor kolom Jumlah / Diskon custom (panel digambar ulang saat stok live masuk)
    const act = document.activeElement, focusId = act && box.contains(act) ? act.id : null;
    const sel = focusId ? [act.selectionStart, act.selectionEnd] : null;
    box.innerHTML = `
      <div class="d-head">
        <div class="d-tags">${brandTag(it.brand)}${rule ? `<span class="tag">${esc(rule.name)}${rule.check ? ' ⚠' : ''}</span>` : ''}${it.type !== 'Persediaan' ? `<span class="tag grey">${esc(it.type)}</span>` : ''}</div>
        <div class="d-code"><span>${esc(it.no)}</span><button class="icon sm" data-copytext="${esc(it.no)}" title="Salin kode">⧉</button></div>
        <div class="d-name">${esc(it.name)}</div>
      </div>

      <div class="d-grid">
        <div class="d-card stock">
          <div class="d-ttl">Stok</div>
          ${liveLine}
          <div class="d-big ${it.stock > 0 ? 'ok' : 'none'}">${fmt.format(it.stock)} <small>tersedia dijual</small></div>
          ${whs.length ? `<div class="whbars">${whs.map(([id, q]) => `
            <div class="whbar${String(id) === selW ? ' on' : ''}${q < 0 ? ' neg' : ''}">
              <span class="wn">${esc(warehouses.get(id))}</span><b>${fmt.format(q)}</b>
              <i style="width:${Math.max(4, Math.round((Math.max(0, q) / maxQ) * 100))}%"></i>
            </div>`).join('')}</div>
            <div class="d-note">Per gudang = stok fisik; "tersedia" sudah dikurangi pesanan.</div>`
          : `<div class="d-note">${it.stock > 0 ? 'Rincian gudang belum ditarik. Klik "Tarik data Accurate".' : 'Tidak ada stok di gudang mana pun.'}</div>`}
        </div>

        <div class="d-card price">
          <div class="d-ttl">Harga <span class="d-base">PL dasar <b>${p.base != null ? rp(p.base) : '–'}</b> · ${p.base != null ? srcLbl : 'belum ada harga'}</span>
            <span class="ppnseg" role="group" aria-label="PPN"><button type="button" data-ppn="ex" class="${Q.ppnIncl ? '' : 'on'}">Excl PPN</button><button type="button" data-ppn="in" class="${Q.ppnIncl ? 'on' : ''}">Incl PPN ${PPN}%</button></span></div>
          ${koefLine(it, p)}
          ${Q.koefEdit === it.id ? koefBox(it, p) : ''}
          ${p.base == null ? `<div class="d-warn">Harga PL produk ini belum ada di Excel. Isi lewat mode <b>Daftar harga</b> → kolom "Harga PL (dasar)".</div>` : ''}
          <div class="tiles">${priceTiles(it, p)}</div>
          <div class="d-tools">
            <label class="qtyin">Jumlah <input type="text" inputmode="numeric" autocomplete="off" id="kQty" value="${esc(Q.qtyRaw ?? String(Q.qty))}"></label>
            <button class="btn sm" id="kCopyAll">Salin ringkasan</button>
            <span class="d-ppnnote">Semua harga <b id="kPpnLbl">${ppnLbl()}</b></span>
          </div>
        </div>
      </div>`;
    if (focusId && $(focusId)) {
      const el = $(focusId); el.focus();
      try { if (sel) el.setSelectionRange(sel[0], sel[1]); } catch { /* bukan kolom teks */ }
    }
  }

  // ---------- stok live ----------
  // Produk yang dibuka ditanyakan langsung ke Accurate (1 permintaan). Jeda 350 ms supaya menggulir dengan ↑/↓
  // tidak memicu permintaan untuk tiap baris yang dilewati; hasil dianggap segar selama 20 dtk.
  let liveT = null;
  function scheduleLive(id, force = false) {
    const lv = Q.live.get(id);
    if (!force && lv && (lv.state === 'loading' || Date.now() - lv.at < 20000)) return; // gagal: tidak diulang otomatis terus-menerus
    clearTimeout(liveT);
    liveT = setTimeout(() => fetchLive(id), force ? 0 : 350);
  }
  async function fetchLive(id) {
    if (id !== Q.selId) return;
    Q.live.set(id, { state: 'loading' });
    if (id === Q.selId) renderDetail();
    try {
      const r = await fetch(`/api/live?id=${id}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || r.status);
      for (const w of d.warehouses || []) if (!warehouses.has(w.id)) warehouses.set(w.id, w.name);
      const it = Q.byId.get(id);
      if (it) { it.stock = d.stock; it.wh = d.wh; }
      Q.live.set(id, { state: 'ok', at: Date.now(), time: new Date(d.at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) });
      // perbarui angka stok di baris daftar tanpa menggambar ulang seluruh daftar
      const row = $('kList').querySelector(`.q-row[data-id="${id}"] .stk`);
      if (row && it) { const s = whStock(it, $('kWh').value); row.className = `stk ${s > 0 ? 'in' : 'out'}`; row.textContent = s > 0 ? fmt.format(s) : 'Habis'; }
    } catch {
      Q.live.set(id, { state: 'err', at: Date.now() });
    }
    if (id === Q.selId) {
      const q = document.activeElement?.id === 'kQty';
      renderDetail();
      if (q) $('kQty')?.focus();
    }
  }

  function render() {
    search();
    renderList();
    renderDetail();
  }
  window.quickRefresh = () => { if (Q.index.length && document.querySelector('.app').dataset.mode === 'quick') render(); };

  function select(id, remember = true) {
    Q.selId = id;
    pref.set('quickSel', id);
    if (remember) {
      Q.recent = [id, ...Q.recent.filter((x) => x !== id)].slice(0, 30);
      pref.set('quickRecent', Q.recent);
    }
    $('kList').querySelectorAll('.q-row').forEach((r) => {
      const on = Number(r.dataset.id) === id;
      r.classList.toggle('sel', on);
      r.setAttribute('aria-selected', on);
      if (on) r.scrollIntoView({ block: 'nearest' });
    });
    renderDetail();
  }

  // ---------- salin ----------
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); } catch { /* abaikan */ } t.remove();
    }
    toast(`Disalin: ${what}`, false, 1800);
  }
  function copyTier(i) {
    const it = Q.byId?.get(Q.selId); if (!it) return;
    const t = priceList(it, priceOf(it))[i];
    if (!t || t.v == null) return;
    const lbl = i === 0 ? 'PL' : t.cls === 'custom' ? `Diskon ${fmt.format(customPct())}%` : t.lbl;
    copy(rp(t.v * Q.qty).replace(/\s/g, ' '), `${lbl} ${rp(t.v)}${Q.qty > 1 ? ' × ' + Q.qty : ''} (${ppnLbl()})`);
  }
  function copyAll() {
    const it = Q.byId?.get(Q.selId); if (!it) return;
    const list = priceList(it, priceOf(it));
    const lines = [`${it.no} — ${it.name}`, `Stok: ${fmt.format(it.stock)}`];
    (it.wh || []).filter(([id]) => warehouses.has(id)).forEach(([id, q]) => lines.push(`  • ${warehouses.get(id)}: ${fmt.format(q)}`));
    lines.push(`Harga (${ppnLbl()}):`);
    list.forEach((t, i) => {
      if (t.v == null) return;
      const lbl = i === 0 ? 'PL' : t.cls === 'custom' ? `Diskon ${fmt.format(customPct())}%` : t.lbl;
      lines.push(`${lbl}: ${rp(t.v)}${Q.qty > 1 ? ` × ${Q.qty} = ${rp(t.v * Q.qty)}` : ''}`);
    });
    copy(lines.join('\n'), 'ringkasan produk');
  }

  // ---------- event ----------
  let t = null;
  $('kq').addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 90); });
  ['kBrand', 'kStock'].forEach((id) => $(id).addEventListener('change', render));
  $('kWh').addEventListener('change', () => { pref.set('quickWh', $('kWh').value); render(); });
  $('kList').addEventListener('click', (e) => {
    const r = e.target.closest('.q-row');
    if (r) select(Number(r.dataset.id));
  });
  $('kDetail').addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) return copyTier(Number(c.dataset.copy));
    const ct = e.target.closest('[data-copytext]');
    if (ct) return copy(ct.dataset.copytext, ct.dataset.copytext);
    if (e.target.id === 'kCopyAll') return copyAll();
    const rl = e.target.closest('[data-relive]');
    if (rl) return scheduleLive(Number(rl.dataset.relive), true);
    const cur = Q.byId?.get(Q.selId);
    if (cur && e.target.closest('[data-koefedit]')) return openKoef(cur);
    if (e.target.closest('[data-koefcancel]')) { closeKoef(); return renderDetail(); }
    if (cur && e.target.closest('[data-koefsave]')) return saveKoef(cur);
    if (cur && e.target.closest('[data-koefreset]')) {
      delete config.itemKoef[cur.id];
      return afterKoefChange(`Koef khusus ${cur.no} dihapus: kembali ke ${priceOf(cur).koefSrc === 'kategori' ? 'kategorinya' : 'koef bawaan'} (${fmt.format(priceOf(cur).koef)}%).`);
    }
    const pp = e.target.closest('[data-ppn]');
    if (pp) {
      Q.ppnIncl = pp.dataset.ppn === 'in';
      pref.set('quickPpn', Q.ppnIncl);
      refreshTiles();
      renderList(); // harga di daftar kiri ikut berganti
    }
  });
  // Kolom Jumlah & Diskon custom: isi kolom dibiarkan apa adanya (boleh kosong saat mengetik ulang);
  // hanya angka di kartu yang diperbarui, panel tidak digambar ulang.
  const keepOnly = (el, re) => {
    const v = el.value, clean = v.replace(re, '');
    if (clean !== v) { const pos = Math.max(0, el.selectionStart - (v.length - clean.length)); el.value = clean; try { el.setSelectionRange(pos, pos); } catch { /* abaikan */ } }
    return clean;
  };
  $('kDetail').addEventListener('input', (e) => {
    if (e.target.id === 'kQty') {
      Q.qtyRaw = keepOnly(e.target, /\D/g);
      Q.qty = Math.max(1, parseInt(Q.qtyRaw, 10) || 1);
      refreshTiles();
    } else if (e.target.id === 'kCustom') {
      Q.cdisc = keepOnly(e.target, /[^\d.,]/g);
      pref.set('quickCustom', Q.cdisc);
      refreshTiles();
    } else if (e.target.id === 'kKoef') {
      Q.kVal = keepOnly(e.target, /[^\d.,]/g);
    } else if (e.target.id === 'kKw') {
      Q.kKw = e.target.value;
      const it = Q.byId?.get(Q.selId), b = it && (brandMap.get(it.brand) || brandMap.get('umum'));
      if (b) { const ki = kwInfo(b, Q.kKw); $('kKwN').textContent = `${fmt.format(ki.n)} produk`; $('kKwEx').textContent = ki.ex; }
      if (Q.kScope !== 'new') { Q.kScope = 'new'; const r = document.querySelector('#kDetail input[name="kScope"][value="new"]'); if (r) r.checked = true; }
    } else if (e.target.name === 'kScope') {
      Q.kScope = e.target.value;
    }
  });
  // keluar dari kolom Jumlah dalam keadaan kosong -> tampilkan lagi 1
  $('kDetail').addEventListener('focusout', (e) => {
    if (e.target.id === 'kQty' && !Q.qtyRaw) { Q.qtyRaw = String(Q.qty); e.target.value = Q.qtyRaw; }
  });
  // Enter di kolom diskon custom = salin harganya
  $('kDetail').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'kCustom') { e.preventDefault(); copyTier(config.tierNames.length + 1); }
    // kolom koefisien: Enter = simpan, Esc = batal
    if (e.target.id === 'kKoef' || e.target.id === 'kKw') {
      const it = Q.byId?.get(Q.selId);
      if (e.key === 'Enter' && it) { e.preventDefault(); saveKoef(it); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeKoef(); renderDetail(); }
    }
  });

  function move(d) {
    if (!Q.results.length) return;
    const i = Q.results.findIndex((it) => it.id === Q.selId);
    const n = Math.min(Q.results.length - 1, Math.max(0, (i < 0 ? 0 : i + d)));
    select(Q.results[n].id, false);
  }
  $('kq').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(8); }
    else if (e.key === 'PageUp') { e.preventDefault(); move(-8); }
    else if (e.key === 'Enter') {
      // Enter / akhir scan barcode: tandai produk terpilih & blok teks supaya scan berikutnya langsung menimpa
      e.preventDefault(); clearTimeout(t); render();
      if (Q.selId) select(Q.selId);
      $('kq').select();
    } else if (e.key === 'Escape') { $('kq').value = ''; render(); }
  });
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('.app').dataset.mode !== 'quick') return;
    const inText = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (e.key === 'F2' || (e.key === '/' && !inText)) { e.preventDefault(); $('kq').focus(); $('kq').select(); return; }
    const digit = /^[1-9]$/.test(e.key) ? Number(e.key) : null;
    if (digit && digit <= config.tierNames.length + 2 && (e.altKey || !inText)) { e.preventDefault(); copyTier(digit - 1); }
  });

  // ---------- mulai ----------
  const startMode = pref.get('mode', 'quick');
  const wait = setInterval(() => {
    if (!config || !products.length) return; // tunggu app.js selesai memuat
    clearInterval(wait);
    if (!Q.index.length) window.quickOnLoad({ warehouses: [...warehouses].map(([id, name]) => ({ id, name })) });
    render();
  }, 100);
  setMode(startMode);
})();
