// Pasang Retail ATS sebagai aplikasi di layar utama HP / desktop (PWA).
if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

// Chrome/Edge (Android & desktop): tombol "Pasang aplikasi" muncul bila browser mengizinkan pemasangan.
// Safari iPhone tidak punya tombol ini: pakai Bagikan -> Tambah ke Layar Utama.
let installEvt = null;
const installBtns = (show) => document.querySelectorAll('[data-install]').forEach((b) => (b.hidden = !show));
addEventListener('beforeinstallprompt', (e) => { installEvt = e; installBtns(true); });
addEventListener('appinstalled', () => { installEvt = null; installBtns(false); });
document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-install]') || !installEvt) return;
  const evt = installEvt;
  installEvt = null;
  installBtns(false);
  evt.prompt();
  await evt.userChoice.catch(() => {});
});
