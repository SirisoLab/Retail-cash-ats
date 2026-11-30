// Retail - ATS: layar "Cek cepat" — cari produk, lihat stok per gudang & semua harga diskon dalam satu layar.
// Memakai fungsi/variabel global dari app.js (products, priceOf, config, warehouses, brandTag, fmt, rp, esc, pref, toast).
(() => {
  const Q = { index: [], results: [], selId: pref.get('quickSel', null), qty: 1, recent: pref.get('quickRecent', []), live: new Map() };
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
    return i >= 0 ? { v: p.tiers[i], lbl: config.tierNames[i] } : { v: p.plk, lbl: 'PL' };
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

  function priceTiles(it, p) {
    const tiles = [{ lbl: 'PL + koefisien', sub: `+${fmt.format(p.koef ?? 0)}% dari PL dasar`, v: p.plk, cls: 'pl' }]
      .concat(config.tierNames.map((n, i) => ({ lbl: n, sub: p.disc?.[i] != null ? `diskon ${fmt.format(p.disc[i])}%` : 'tidak dipakai', v: p.tiers[i] })));
    return tiles.map((t, i) => `<div class="tile ${t.cls || ''}${t.v == null ? ' off' : ''}">
        <div class="t-top"><span class="t-lbl">${esc(t.lbl)}</span><kbd>${i + 1}</kbd></div>
        <div class="t-val">${t.v != null ? rp(t.v) : '–'}</div>
        <div class="t-sub">${esc(t.sub)}</div>
        ${t.v != null && Q.qty > 1 ? `<div class="t-tot">× ${fmt.format(Q.qty)} = <b>${rp(t.v * Q.qty)}</b></div>` : ''}
        ${t.v != null ? `<button class="t-copy" data-copy="${i}" title="Salin harga">Salin</button>` : ''}
      </div>`).join('');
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
    const srcLbl = p.src === 'manual' ? 'diisi manual' : p.src === 'excel' ? `dari Excel PL${it.sku ? ' (SKU ' + esc(it.sku) + ')' : ''}` : '';
    const whs = (it.wh || []).filter(([id]) => warehouses.has(id)).sort((a, b) => b[1] - a[1]);
    const maxQ = Math.max(1, ...whs.map(([, q]) => q));
    const selW = $('kWh').value;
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
          <div class="d-ttl">Harga <span class="d-base">PL dasar <b>${p.base != null ? rp(p.base) : '–'}</b> · ${p.base != null ? srcLbl : 'belum ada harga'}</span></div>
          ${p.base == null ? `<div class="d-warn">Harga PL produk ini belum ada di Excel. Isi lewat mode <b>Daftar harga</b> → kolom "Harga PL (dasar)".</div>` : ''}
          <div class="tiles">${priceTiles(it, p)}</div>
          <div class="d-tools">
            <label class="qtyin">Jumlah <input type="number" id="kQty" min="1" step="1" value="${Q.qty}"></label>
            <button class="btn sm" id="kCopyAll">Salin ringkasan</button>
          </div>
        </div>
      </div>`;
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
    const p = priceOf(it);
    const v = i === 0 ? p.plk : p.tiers[i - 1];
    if (v == null) return;
    const lbl = i === 0 ? 'PL' : config.tierNames[i - 1];
    copy(rp(v * Q.qty).replace(/\s/g, ' '), `${lbl} ${rp(v)}${Q.qty > 1 ? ' × ' + Q.qty : ''}`);
  }
  function copyAll() {
    const it = Q.byId?.get(Q.selId); if (!it) return;
    const p = priceOf(it);
    const lines = [`${it.no} — ${it.name}`, `Stok: ${fmt.format(it.stock)}`];
    (it.wh || []).filter(([id]) => warehouses.has(id)).forEach(([id, q]) => lines.push(`  • ${warehouses.get(id)}: ${fmt.format(q)}`));
    if (p.plk != null) lines.push(`PL: ${rp(p.plk)}`);
    config.tierNames.forEach((n, i) => { if (p.tiers[i] != null) lines.push(`${n}: ${rp(p.tiers[i])}${Q.qty > 1 ? ` × ${Q.qty} = ${rp(p.tiers[i] * Q.qty)}` : ''}`); });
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
    if (rl) scheduleLive(Number(rl.dataset.relive), true);
  });
  $('kDetail').addEventListener('input', (e) => {
    if (e.target.id !== 'kQty') return;
    Q.qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
    const pos = e.target.selectionStart;
    renderDetail();
    const q = $('kQty'); q.focus(); try { q.setSelectionRange(pos, pos); } catch { /* number input */ }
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
    if (digit && digit <= config.tierNames.length + 1 && (e.altKey || !inText)) { e.preventDefault(); copyTier(digit - 1); }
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
