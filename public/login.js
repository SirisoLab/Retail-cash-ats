// Halaman login Retail ATS
(() => {
  const $ = (id) => document.getElementById(id);
  const msg = (text, kind = 'err') => { $('lMsg').textContent = text; $('lMsg').className = 'login-msg ' + (text ? kind : ''); };
  let lockTimer = null;

  // terkunci karena terlalu banyak percobaan: tombol dimatikan + hitung mundur
  function lock(seconds) {
    clearInterval(lockTimer);
    let left = seconds;
    const tick = () => {
      if (left <= 0) { clearInterval(lockTimer); $('lBtn').disabled = false; msg(''); return; }
      const m = Math.floor(left / 60), s = left % 60;
      msg(`Terlalu banyak percobaan gagal. Coba lagi dalam ${m ? m + ' menit ' : ''}${s} detik.`);
      $('lBtn').disabled = true;
      left--;
    };
    tick();
    lockTimer = setInterval(tick, 1000);
  }

  fetch('/api/auth-state').then((r) => r.json()).then((d) => {
    if (!d.ready) { msg('Belum ada akun. Admin perlu membuat akun dulu di PC server: npm run user -- add <nama>', 'info'); $('lBtn').disabled = true; }
  }).catch(() => {});

  $('lShow').onclick = () => {
    const p = $('lPass'), show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('lShow').textContent = show ? 'Sembunyi' : 'Lihat';
    p.focus();
  };

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('lUser').value.trim(), password = $('lPass').value;
    if (!username || !password) return msg('Isi username dan password.');
    $('lBtn').disabled = true; $('lBtn').textContent = 'Memeriksa…'; msg('');
    try {
      const r = await fetch('/api/login', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-ATS-Request': '1' },
        body: JSON.stringify({ username, password }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) { location.replace('/'); return; }
      $('lPass').value = '';
      if (r.status === 429 && d.retryAfter) lock(d.retryAfter);
      else { msg(d.error || 'Gagal masuk.'); $('lBtn').disabled = false; $('lPass').focus(); }
    } catch {
      msg('Tidak bisa terhubung ke server. Periksa koneksi.'); $('lBtn').disabled = false;
    } finally {
      $('lBtn').textContent = 'Masuk';
    }
  });
})();
