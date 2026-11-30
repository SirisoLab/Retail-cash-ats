// Retail - ATS front-end
const $ = (id) => document.getElementById(id);
let pageSize = 100;
const fmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const rp = (n) => (n == null ? '–' : 'Rp ' + fmt.format(n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ROUNDS = [[0, 'Tanpa'], [100, 'Ratusan'], [1000, 'Ribuan']];

// penyimpanan preferensi tampilan (aman bila localStorage diblokir)
const pref = {
  get(k, d) { try { const v = localStorage.getItem('ats.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ats.' + k, JSON.stringify(v)); } catch { /* abaikan */ } },
};

function toast(msg, isErr = false, ms = 4500) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

// lencana brand: monogram 2 huruf dengan warna tetap per brand (palet hangat)
const BRAND_HUES = ['#c4572f', '#4d8a5c', '#c98d1f', '#3d6f8e', '#8a5a96', '#a8453c', '#5f7d6b', '#9a7048'];
function brandTag(id) {
  const name = (brandMap.get(id)?.name || id).replace(/ \(.*\)$/, '');
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const color = id === 'umum' ? 'var(--muted)' : BRAND_HUES[h % BRAND_HUES.length];
  const mono = name.replace(/[^A-Za-z]/g, '').slice(0, 2) || '?';
  return `<span class="brand" style="--b:${color}"><i class="mono">${esc(mono)}</i>${esc(name)}</span>`;
}

// tanggal di header
try {
  $('today').textContent = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
} catch { /* abaikan */ }

let config = null;
let products = [];
let brandMap = new Map();
let view = [];
let page = 0;
let sort = { key: 'no', dir: 1 };
let saveTimer = null;

// ---------- aturan per lini produk ----------
// Item dicocokkan ke aturan lewat awalan kode (prioritas) atau kata di nama. Awalan/kata terpanjang menang.
const ruleCache = new Map();
const ruleSets = new Map();
const normKey = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const splitList = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

function resetRules() {
  ruleCache.clear();
  ruleSets.clear();
}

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

function itemCodes(it) {
  // "SE DOMF01102, MCB..." / "SE- C100N320FM, ..." -> kode setelah awalan brand; juga dari kode item "SE-DOMF01102"
  const out = [];
  const m = String(it.name ?? '').match(/^\s*[A-Za-z]+[\s-]+([^,\s]+)/);
  if (m) out.push(normKey(m[1]));
  out.push(normKey(String(it.no ?? '').replace(/^[A-Za-z]+-/, '')));
  return out.filter(Boolean);
}

function ruleFor(it) {
  const b = brandMap.get(it.brand);
  if (!b?.rules?.length) return null;
  if (ruleCache.has(it.id)) return ruleCache.get(it.id);
  const codes = itemCodes(it);
  const text = ' ' + String(it.name ?? '').toUpperCase() + ' ';
  let best = null, bestScore = 0;
  for (const { r, pf, wd } of compiledRules(b)) {
    let s = 0;
    for (const p of pf) if (p.length + 1000 > s && codes.some((c) => c.startsWith(p))) s = 1000 + p.length;
    if (!s) for (const w of wd) if (w.length > s && text.includes(w)) s = w.length;
    if (s > bestScore) { bestScore = s; best = r; }
  }
  ruleCache.set(it.id, best);
  return best;
}

// ---------- hitung harga ----------
function roundUp(x, step) {
  x = Math.round(x * 1e6) / 1e6; // buang noise floating point
  return step > 0 ? Math.ceil(x / step) * step : Math.round(x);
}

function priceOf(it) {
  const b = brandMap.get(it.brand) || brandMap.get('umum');
  const rule = ruleFor(it);
  const base = it.manual ?? it.pl ?? null; // manual > Excel PL (harga jual Accurate tidak dipakai)
  const sk = rule || b; // koefisien & diskon dari aturan lini bila ada, PPN & pembulatan dari brand
  const info = { koef: sk?.koef || 0, ppn: b?.ppn || 0, disc: config.tierNames.map((_, i) => (sk?.disc?.[i] == null || sk.disc[i] === '' ? null : sk.disc[i])) };
  if (!base) return { base: null, src: null, plk: null, tiers: config.tierNames.map(() => null), rule, ...info };
  const plk = base * (1 + (sk?.koef || 0) / 100);
  const net = plk / (1 + (b?.ppn || 0) / 100);
  const tiers = config.tierNames.map((_, i) => {
    const d = sk?.disc?.[i];
    return d == null || d === '' ? null : roundUp(net * (1 - d / 100), b.round || 0);
  });
  return { base, src: it.manual != null ? 'manual' : 'excel', plk: Math.round(plk), tiers, rule, ...info };
}

const autoBase = (it) => it.pl ?? null;

// ---------- pengaturan ----------
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(config) });
  }, 400);
}

function numInput(val, attrs = '') {
  return `<input type="number" step="any" ${attrs} value="${val ?? ''}">`;
}

function renderConfig() {
  const t = $('cfgTable');
  const head = `<tr><th>Brand</th><th class="num">Koefisien PL (%)</th><th class="num">Bagi PPN (%)</th><th>Pembulatan</th>` +
    config.tierNames.map((n, i) => `<th class="num">Diskon <input type="text" data-tier="${i}" value="${esc(n)}"> (%)</th>`).join('') + '</tr>';
  const allRow = `<tr class="all"><td class="brandcell">Semua brand</td>
    <td class="num">${numInput('', 'data-all="koef" placeholder="isi → timpa"')}</td>
    <td class="num">${numInput('', 'data-all="ppn" placeholder="isi → timpa"')}</td><td></td>` +
    config.tierNames.map((_, i) => `<td class="num">${numInput('', `data-all="d${i}" placeholder="isi → timpa"`)}</td>`).join('') + '</tr>';
  const rows = config.brands.map((b, bi) => `<tr>
    <td class="brandcell">${esc(b.name)}${b.rules?.length ? ' <span class="tag" title="Item tanpa aturan lini memakai angka di baris ini">+ aturan lini</span>' : ''}</td>
    <td class="num">${numInput(b.koef, `data-b="${bi}" data-f="koef"`)}</td>
    <td class="num">${numInput(b.ppn, `data-b="${bi}" data-f="ppn"`)}</td>
    <td><select data-b="${bi}" data-f="round">${ROUNDS.map(([v, l]) => `<option value="${v}" ${v === b.round ? 'selected' : ''}>${l}</option>`).join('')}</select></td>` +
    config.tierNames.map((_, i) => `<td class="num">${numInput(b.disc[i], `data-b="${bi}" data-d="${i}"`)}</td>`).join('') + '</tr>').join('');
  t.innerHTML = head + allRow + rows;
}

function parseNum(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

$('cfgTable').addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.tier != null) {
    config.tierNames[+el.dataset.tier] = el.value;
    renderRules();
    renderTable(false);
  } else if (el.dataset.all) {
    const v = parseNum(el.value);
    if (el.dataset.all === 'koef' || el.dataset.all === 'ppn') {
      config.brands.forEach((b) => { b[el.dataset.all] = v ?? 0; });
    } else {
      const i = +el.dataset.all.slice(1);
      config.brands.forEach((b) => { b.disc[i] = v; });
    }
    renderConfig();
    const again = document.querySelector(`[data-all="${el.dataset.all}"]`);
    if (again) { again.value = el.value; again.focus(); }
    renderTable(true);
  } else if (el.dataset.b != null) {
    const b = config.brands[+el.dataset.b];
    if (el.dataset.d != null) b.disc[+el.dataset.d] = parseNum(el.value);
    else if (el.dataset.f === 'round') b.round = Number(el.value);
    else b[el.dataset.f] = parseNum(el.value) ?? 0;
    renderTable(true);
  } else return;
  scheduleSave();
});

// ---------- panel pengaturan (drawer bawah) ----------
function setDrawer(open, tab) {
  $('drawer').hidden = !open;
  $('btnToggle').setAttribute('aria-expanded', String(open));
  $('btnToggle').classList.toggle('active', open);
  document.querySelector('.app').classList.toggle('drawer-open', open);
  pref.set('drawerOpen', open);
  if (tab) setTab(tab);
}
function setTab(tab) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('panelBrand').hidden = tab !== 'brand';
  $('panelRules').hidden = tab !== 'rules';
  pref.set('drawerTab', tab);
}
$('btnToggle').onclick = () => setDrawer($('drawer').hidden);
$('btnDrawerClose').onclick = () => setDrawer(false);
$('btnDrawerMax').onclick = () => $('drawer').classList.toggle('max');
document.querySelectorAll('.tab').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });

// tarik pegangan untuk mengubah tinggi panel
(() => {
  const h = $('drawerHandle');
  let startY = 0, startH = 0;
  const move = (e) => {
    const px = Math.min(window.innerHeight * 0.8, Math.max(180, startH + (startY - e.clientY)));
    document.documentElement.style.setProperty('--drawer-h', px + 'px');
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    pref.set('drawerH', parseInt(getComputedStyle($('drawer')).height, 10));
  };
  h.addEventListener('pointerdown', (e) => {
    startY = e.clientY;
    startH = $('drawer').getBoundingClientRect().height;
    $('drawer').classList.remove('max');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    e.preventDefault();
  });
})();

// ---------- tabel produk ----------
const COLS = [
  { key: 'no', label: 'Kode', get: (r) => r.it.no },
  { key: 'name', label: 'Nama', get: (r) => r.it.name },
  { key: 'brand', label: 'Brand', get: (r) => brandMap.get(r.it.brand)?.name || r.it.brand },
  { key: 'line', label: 'Lini', get: (r) => r.p.rule?.name ?? null },
  { key: 'stock', label: 'Stok', num: true, get: (r) => stockOf(r.it) },
  { key: 'wh', label: 'Gudang', get: (r) => whText(r.it) || null },
  { key: 'base', label: 'Harga PL (dasar)', num: true, get: (r) => r.p.base },
  { key: 'plk', label: 'PL + koefisien', num: true, get: (r) => r.p.plk },
];

// ---------- stok per gudang ----------
let warehouses = new Map(); // id -> nama
const whSel = () => $('fWh').value;
// stok yang ditampilkan: total tersedia (semua gudang) atau jumlah di gudang terpilih
function stockOf(it) {
  const w = whSel();
  if (!w) return it.stock;
  const e = it.wh?.find(([id]) => String(id) === w);
  return e ? e[1] : 0;
}
const whList = (it) => (it.wh || []).filter(([id]) => warehouses.has(id)).sort((a, b) => b[1] - a[1]);
const whText = (it) => whList(it).map(([id, q]) => `${warehouses.get(id)}: ${fmt.format(q)}`).join('; ');
function whCell(it) {
  const list = whList(it);
  if (!list.length) return '<span class="muted">–</span>';
  const sel = whSel();
  return '<div class="whs">' + list.map(([id, q]) =>
    `<span class="wh${String(id) === sel ? ' on' : ''}${q < 0 ? ' neg' : ''}" title="${esc(warehouses.get(id))}">${esc(warehouses.get(id))}<b>${fmt.format(q)}</b></span>`).join('') + '</div>';
}

function headerCols() {
  return [...COLS, ...config.tierNames.map((n, i) => ({ key: 't' + i, label: n, num: true, get: (r) => r.p.tiers[i] }))];
}

function applyFilters() {
  const q = $('q').value.trim().toLowerCase();
  const brand = $('fBrand').value, type = $('fType').value, line = $('fLine').value;
  const onlyStock = $('fStock').checked, onlyPrice = $('fPrice').checked, hideSusp = $('fSusp').checked, onlyNoBase = $('fNoBase').checked;
  const rows = [];
  for (const it of products) {
    if (brand && it.brand !== brand) continue;
    if (type && it.type !== type) continue;
    if (onlyStock && !(stockOf(it) > 0)) continue;
    if (hideSusp && it.suspended) continue;
    if (q && !((it.no + ' ' + it.name + ' ' + (it.sku || '')).toLowerCase().includes(q))) continue;
    const p = priceOf(it);
    if (onlyPrice && p.base == null) continue;
    if (onlyNoBase && p.base != null) continue;
    if (line) {
      if (line === '__none') { if (!brandMap.get(it.brand)?.rules?.length || p.rule) continue; }
      else if (p.rule?.id !== line) continue;
    }
    rows.push({ it, p });
  }
  const col = headerCols().find((c) => c.key === sort.key) || COLS[0];
  rows.sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; // kosong selalu di bawah
    if (y == null) return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true })) * sort.dir;
  });
  view = rows;
}

function renderTable(refilter = true) {
  if (refilter) applyFilters();
  const cols = headerCols();
  $('prodHead').innerHTML = '<tr>' + cols.map((c) =>
    `<th class="${c.num ? 'num' : ''}${c.key.startsWith('t') && c.key.length === 2 ? ' tier' : ''}${sort.key === c.key ? ' sorted' : ''}" data-sort="${c.key}">${esc(c.label)}${sort.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr>';
  const pages = Math.max(1, Math.ceil(view.length / pageSize));
  page = Math.min(page, pages - 1);
  const slice = view.slice(page * pageSize, (page + 1) * pageSize);
  $('prodBody').innerHTML = slice.map(({ it, p }) => {
    const srcCls = p.src === 'excel' ? 'src-excel' : p.src === 'manual' ? 'src-manual' : 'src-acc';
    const ab = autoBase(it);
    const srcTip = it.manual != null ? 'Diisi manual. Kosongkan untuk kembali ke harga otomatis.'
      : it.pl != null ? `Otomatis dari Excel (SKU ${it.sku}). Ketik angka untuk menimpa.`
      : 'Belum ada harga PL di Excel. Ketik untuk mengisi.';
    const ph = ab != null ? fmt.format(ab) : 'isi PL';
    return `<tr data-id="${it.id}">
      <td class="code">${esc(it.no)}</td>
      <td class="name"><div title="${esc(it.name)}">${esc(it.name)}</div></td>
      <td>${brandTag(it.brand)}</td>
      <td class="muted line" title="${p.rule ? esc(p.rule.name) : ''}">${p.rule ? esc(p.rule.name) + (p.rule.check ? ' <span class="chk" title="Pemetaan lini ini tebakan, mohon dicek">⚠</span>' : '') : '–'}</td>
      <td class="num"><span class="stk ${stockOf(it) > 0 ? 'in' : 'out'}">${fmt.format(stockOf(it))}</span></td>
      <td class="whcell">${whCell(it)}</td>
      <td class="num" title="${esc(srcTip)}"><input class="plin ${srcCls}${it.manual != null ? ' is-manual' : ''}" type="number" min="0" step="any" data-id="${it.id}" value="${it.manual ?? ''}" placeholder="${ph}"></td>
      <td class="num plk">${rp(p.plk)}</td>` +
      p.tiers.map((v, i) => `<td class="num disc" data-t="${i}">${rp(v)}</td>`).join('') + '</tr>';
  }).join('') || `<tr><td colspan="${cols.length}" class="empty">${products.length ? 'Tidak ada produk yang cocok dengan filter.' : 'Belum ada data. Klik “Tarik data Accurate”.'}</td></tr>`;
  const from = view.length ? page * pageSize + 1 : 0;
  $('count').textContent = `${fmt.format(view.length)} dari ${fmt.format(products.length)} produk`;
  $('pageinfo').textContent = `${fmt.format(from)}–${fmt.format(Math.min(view.length, (page + 1) * pageSize))} · Hal. ${page + 1}/${pages}`;
  $('prev').disabled = $('first').disabled = page === 0;
  $('next').disabled = page >= pages - 1;
  $('tablewrap').scrollTop = refilter ? 0 : $('tablewrap').scrollTop;
  syncStatHighlight();
  if (window.quickRefresh) window.quickRefresh(); // layar Cek cepat ikut berubah
}

// ---------- ringkasan angka (bisa diklik = filter cepat) ----------
function updateStats() {
  const active = products.filter((it) => it.type === 'Persediaan' && !it.suspended);
  const noBase = active.filter((it) => (it.manual ?? it.pl ?? null) == null).length;
  $('vTotal').textContent = fmt.format(active.length);
  $('vStock').textContent = fmt.format(active.filter((it) => it.stock > 0).length);
  $('vNoBase').textContent = fmt.format(noBase);
  $('vManual').textContent = fmt.format(products.filter((it) => it.manual != null).length);
}

function syncStatHighlight() {
  $('stStock').classList.toggle('on', $('fStock').checked);
  $('stNoBase').classList.toggle('on', $('fNoBase').checked);
}

function resetFilters() {
  $('q').value = '';
  $('fBrand').value = $('fLine').value = $('fWh').value = '';
  $('fType').value = 'Persediaan';
  $('fStock').checked = $('fPrice').checked = $('fNoBase').checked = false;
  $('fSusp').checked = true;
  page = 0;
  renderTable();
}
$('btnReset').onclick = resetFilters;
$('stTotal').onclick = resetFilters;
$('stStock').onclick = () => { $('fStock').checked = !$('fStock').checked; page = 0; renderTable(); };
$('stNoBase').onclick = () => { $('fNoBase').checked = !$('fNoBase').checked; page = 0; renderTable(); };
$('stManual').onclick = () => toast('Harga PL manual diisi langsung di kolom “Harga PL (dasar)” atau lewat Data ▾ Impor PL manual.');

// isi / hapus harga PL manual langsung di tabel; baris diperbarui di tempat supaya Tab tetap lanjut ke baris berikutnya
$('prodBody').addEventListener('change', async (e) => {
  const el = e.target.closest('.plin');
  if (!el) return;
  const it = products.find((x) => String(x.id) === el.dataset.id);
  if (!it) return;
  const price = el.value === '' ? null : Number(el.value);
  if (price != null && !(price > 0)) { el.value = it.manual ?? ''; return; }
  const r = await fetch('/api/manual-pl', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, price }) });
  if (!r.ok) { el.value = it.manual ?? ''; return; }
  it.manual = price;
  const p = priceOf(it);
  const tr = el.closest('tr');
  tr.querySelector('.plk').textContent = rp(p.plk);
  tr.querySelectorAll('[data-t]').forEach((td) => { td.textContent = rp(p.tiers[+td.dataset.t]); });
  el.classList.toggle('is-manual', price != null);
  el.className = el.className.replace(/src-\w+/, p.src === 'excel' ? 'src-excel' : p.src === 'manual' ? 'src-manual' : 'src-acc');
  const ab = autoBase(it);
  el.placeholder = ab != null ? fmt.format(ab) : 'isi PL';
  updateStats();
  refreshStatus();
});

$('prodHead').addEventListener('click', (e) => {
  const th = e.target.closest('th');
  if (!th) return;
  const key = th.dataset.sort;
  sort = { key, dir: sort.key === key ? -sort.dir : 1 };
  renderTable();
});
['q', 'fBrand', 'fType', 'fLine', 'fWh', 'fStock', 'fPrice', 'fNoBase', 'fSusp'].forEach((id) =>
  $(id).addEventListener(id === 'q' ? 'input' : 'change', () => { page = 0; renderTable(); }));
$('prev').onclick = () => { page--; renderTable(false); $('tablewrap').scrollTop = 0; };
$('next').onclick = () => { page++; renderTable(false); $('tablewrap').scrollTop = 0; };
$('first').onclick = () => { page = 0; renderTable(false); $('tablewrap').scrollTop = 0; };
$('pageSize').onchange = (e) => { pageSize = Number(e.target.value); pref.set('pageSize', pageSize); page = 0; renderTable(false); };

// ---------- kartu aturan per lini ----------
function brandsWithRules() {
  return config.brands.filter((b) => b.rules);
}

function ruleCounts(brand) {
  const counts = new Map();
  let none = 0;
  for (const it of products) {
    if (it.brand !== brand.id) continue;
    const r = ruleFor(it);
    if (r) counts.set(r.id, (counts.get(r.id) || 0) + 1);
    else none++;
  }
  return { counts, none };
}

function renderRules() {
  const sel = $('ruleBrand');
  const list = brandsWithRules();
  const cur = sel.value || list[0]?.id;
  sel.innerHTML = list.map((b) => `<option value="${esc(b.id)}" ${b.id === cur ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  const brand = list.find((b) => b.id === sel.value);
  const t = $('ruleTable');
  if (!brand) { t.innerHTML = ''; return; }
  const { counts, none } = ruleCounts(brand);
  const head = '<tr><th title="Pemetaan tebakan, mohon dicek">Cek</th><th>Lini</th><th>Awalan kode</th><th>Kata di nama</th><th class="num">Koef (%)</th>' +
    config.tierNames.map((n) => `<th class="num">${esc(n)} (%)</th>`).join('') + '<th class="num">Item</th><th></th></tr>';
  const rows = brand.rules.map((r, ri) => `<tr>
    <td><input type="checkbox" data-r="${ri}" data-f="check" ${r.check ? 'checked' : ''}></td>
    <td><input type="text" style="width:230px" data-r="${ri}" data-f="name" value="${esc(r.name)}"></td>
    <td><input type="text" style="width:170px" data-r="${ri}" data-f="prefixes" value="${esc(r.prefixes)}" placeholder="LC1, LR2"></td>
    <td><input type="text" style="width:190px" data-r="${ri}" data-f="words" value="${esc(r.words)}" placeholder="CONTACTOR"></td>
    <td class="num">${numInput(r.koef, `data-r="${ri}" data-f="koef"`)}</td>` +
    config.tierNames.map((_, i) => `<td class="num">${numInput(r.disc[i], `data-r="${ri}" data-d="${i}"`)}</td>`).join('') +
    `<td class="num" data-count="${esc(r.id)}">${fmt.format(counts.get(r.id) || 0)}</td>
    <td><button class="link" data-del="${ri}" title="Hapus aturan">Hapus</button></td></tr>`).join('');
  t.innerHTML = head + rows;
  $('ruleNone').textContent = `${fmt.format(none)} item ${brand.name} tanpa aturan lini → memakai angka brand (tab “per brand”).`;
}

function refreshRuleCounts() {
  const brand = brandsWithRules().find((b) => b.id === $('ruleBrand').value);
  if (!brand) return;
  const { counts, none } = ruleCounts(brand);
  document.querySelectorAll('#ruleTable [data-count]').forEach((td) => { td.textContent = fmt.format(counts.get(td.dataset.count) || 0); });
  $('ruleNone').textContent = `${fmt.format(none)} item ${brand.name} tanpa aturan lini → memakai angka brand (tab “per brand”).`;
}

function renderLineFilter() {
  const sel = $('fLine');
  const cur = sel.value;
  sel.innerHTML = '<option value="">Semua lini</option><option value="__none">Tanpa aturan lini</option>' +
    brandsWithRules().map((b) => `<optgroup label="${esc(b.name)}">` +
      b.rules.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('') + '</optgroup>').join('');
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : '';
}

$('ruleBrand').addEventListener('change', renderRules);
$('ruleTable').addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.r == null) return;
  const brand = brandsWithRules().find((b) => b.id === $('ruleBrand').value);
  const r = brand.rules[+el.dataset.r];
  if (el.dataset.d != null) r.disc[+el.dataset.d] = parseNum(el.value);
  else if (el.dataset.f === 'check') r.check = el.checked;
  else if (el.dataset.f === 'koef') r.koef = parseNum(el.value) ?? 0;
  else r[el.dataset.f] = el.value;
  resetRules();
  refreshRuleCounts();
  if (el.dataset.f === 'name') renderLineFilter();
  renderTable(true);
  scheduleSave();
});
$('ruleTable').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (!del) return;
  const brand = brandsWithRules().find((b) => b.id === $('ruleBrand').value);
  const r = brand.rules[+del.dataset.del];
  if (!confirm(`Hapus aturan "${r.name}"? Item-itemnya akan memakai skema umum ${brand.name}.`)) return;
  brand.rules.splice(+del.dataset.del, 1);
  resetRules(); renderRules(); renderLineFilter(); renderTable(true); scheduleSave();
});
$('btnAddRule').onclick = () => {
  const brand = brandsWithRules().find((b) => b.id === $('ruleBrand').value);
  if (!brand) return;
  brand.rules.push({ id: 'r' + Date.now(), name: 'Aturan baru', koef: brand.koef, disc: config.tierNames.map(() => null), prefixes: '', words: '', check: false });
  resetRules(); renderRules(); renderLineFilter(); scheduleSave();
};
$('btnUnmatched').onclick = () => {
  const id = $('ruleBrand').value;
  $('fBrand').value = id;
  $('fLine').value = '__none';
  $('fType').value = 'Persediaan';
  page = 0;
  renderTable();
  toast(`Menampilkan item ${brandMap.get(id)?.name} yang tidak cocok aturan lini mana pun (tabel di atas).`);
};

// ---------- CSV ----------
$('btnCsv').onclick = () => {
  const cols = headerCols();
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.map((c) => q(c.label)).join(',')];
  for (const r of view) lines.push(cols.map((c) => { const v = c.get(r); return typeof v === 'number' ? v : q(v); }).join(','));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `retail-ats-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
};

// ---------- sinkron & impor ----------
async function loadProducts() {
  const r = await (await fetch('/api/products')).json();
  products = r.items;
  warehouses = new Map((r.warehouses || []).map((w) => [w.id, w.name]));
  const curWh = $('fWh').value;
  $('fWh').innerHTML = '<option value="">Semua gudang</option>' +
    (r.warehouses || []).map((w) => `<option value="${w.id}">${esc(w.name)}</option>`).join('');
  $('fWh').value = warehouses.has(Number(curWh)) ? curWh : '';
  const used = new Set(products.map((p) => p.brand));
  $('fBrand').innerHTML = '<option value="">Semua brand</option>' +
    config.brands.filter((b) => used.has(b.id)).map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  resetRules();
  renderRules();
  updateStats();
  if (window.quickOnLoad) window.quickOnLoad(r);
  renderTable();
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'belum pernah';
}

async function refreshStatus() {
  const s = await (await fetch('/api/status')).json();
  $('dbname').textContent = s.db ? s.db : 'Accurate Online';
  const busy = s.sync.running;
  $('btnSync').disabled = busy;
  $('syncpill').classList.toggle('busy', busy);
  $('syncpill').classList.toggle('err', !busy && !!s.sync.error);
  $('syncbar').style.width = busy && s.sync.total ? Math.round((s.sync.done / s.sync.total) * 100) + '%' : '0';
  $('syncinfo').textContent = busy
    ? (s.sync.phase === 'gudang' ? `Menarik stok per gudang… ${fmt.format(s.sync.done)} / ${fmt.format(s.sync.total)} item` : `Menarik data dari Accurate… ${fmt.format(s.sync.done)} / ${fmt.format(s.sync.total)}`)
    : s.sync.error ? `Gagal menarik data: ${s.sync.error}` : `Terakhir ditarik ${fmtDate(s.syncedAt)}`;
  $('importInfo').textContent = s.pl.importedAt
    ? `Harga PL dari Excel: ${fmt.format(s.pl.count)} SKU diimpor (${fmtDate(s.pl.importedAt)}), ${fmt.format(s.pl.matched)} cocok dengan item Accurate` +
      (s.pl.ambiguous ? `, ${s.pl.ambiguous} SKU ganda dilewati.` : '.') +
      ' Item tanpa kecocokan belum punya harga sampai PL-nya diisi manual.'
    : 'Belum ada harga PL dari Excel. Klik "Impor Excel PL"; tanpa itu, produk belum punya harga dasar (bisa diisi manual).';
  if (s.manual) $('importInfo').textContent += ` Harga PL manual: ${fmt.format(s.manual)} item (menimpa Excel).`;
  return s;
}

let polling = null;
function poll() {
  clearInterval(polling);
  polling = setInterval(async () => {
    const s = await refreshStatus();
    if (!s.sync.running) {
      clearInterval(polling);
      await loadProducts();
      if (!s.sync.error) toast(`Selesai: ${fmt.format(products.length)} produk diperbarui dari Accurate.`);
    }
  }, 1500);
}

// menu "Data": tutup setelah memilih / klik di luar
document.addEventListener('click', (e) => {
  const m = $('dataMenu');
  if (m.open && (!m.contains(e.target) || e.target.closest('.menu-pop button'))) m.open = false;
});

$('btnSync').onclick = async () => {
  await fetch('/api/sync', { method: 'POST' });
  await refreshStatus();
  poll();
};

$('btnImport').onclick = () => $('fileImport').click();
$('fileImport').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('importInfo').textContent = 'Mengimpor…';
  const r = await fetch('/api/import-pl', { method: 'POST', body: await f.arrayBuffer() });
  e.target.value = '';
  if (!r.ok) { toast('Impor gagal: ' + (await r.text()), true); return; }
  const x = await r.json();
  await refreshStatus();
  await loadProducts();
  toast(`Impor Excel PL selesai: ${fmt.format(x.count)} SKU, ${fmt.format(x.matched)} cocok dengan item Accurate.`);
};

// impor PL manual dari CSV / Excel (kolom "Kode" + "Harga PL")
$('btnImportManual').onclick = () => $('fileManual').click();
$('fileManual').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const r = await fetch('/api/import-manual-pl', { method: 'POST', body: await f.arrayBuffer() });
  e.target.value = '';
  if (!r.ok) { toast('Impor gagal: ' + (await r.text()), true); return; }
  const x = await r.json();
  await loadProducts();
  await refreshStatus();
  let msg = `Impor PL manual selesai: ${x.updated} item diperbarui, ${x.same} sama dengan harga otomatis (dilewati).`;
  if (x.notFoundCount) msg += `\n\n${x.notFoundCount} kode tidak ditemukan di Accurate:\n${x.notFound.slice(0, 15).join(', ')}${x.notFoundCount > 15 ? ', …' : ''}`;
  if (x.ambiguousCount) msg += `\n\n${x.ambiguousCount} kode cocok ke lebih dari satu item (dilewati):\n${x.ambiguous.slice(0, 15).join(', ')}`;
  toast(msg, !!(x.notFoundCount || x.ambiguousCount), 12000);
};

// ---------- start ----------
(async () => {
  config = await (await fetch('/api/config')).json();
  const pad = (o) => { while (o.disc.length < config.tierNames.length) o.disc.push(null); };
  config.brands.forEach((b) => { pad(b); (b.rules || []).forEach(pad); });
  brandMap = new Map(config.brands.map((b) => [b.id, b]));
  renderConfig();
  renderLineFilter();
  pageSize = pref.get('pageSize', 100);
  $('pageSize').value = String(pageSize);
  const dh = pref.get('drawerH', null);
  if (dh) document.documentElement.style.setProperty('--drawer-h', Math.min(dh, window.innerHeight * 0.8) + 'px');
  setTab(pref.get('drawerTab', 'brand'));
  setDrawer(pref.get('drawerOpen', false));
  const s = await refreshStatus();
  await loadProducts();
  if (s.sync.running) poll();
})();
