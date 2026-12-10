// Service worker Retail ATS: membuat situs bisa dipasang sebagai aplikasi (PWA).
// Sengaja TIDAK menyimpan data apa pun di perangkat: stok & harga selalu diambil langsung dari server,
// dan data yang hanya boleh dilihat setelah login tidak tertinggal di cache HP.
// Bila tidak ada internet, yang tampil halaman pemberitahuan singkat, bukan layar error browser.
const OFFLINE = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Retail ATS · Offline</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2a221c;color:#f6efe6;
font:15px/1.5 system-ui,"Segoe UI",sans-serif;text-align:center;padding:24px;box-sizing:border-box}
b{display:block;font-size:19px;margin-bottom:6px}a{display:inline-block;margin-top:16px;padding:10px 20px;
border-radius:999px;background:#c4572f;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div><b>Tidak ada koneksi</b>Retail ATS butuh internet untuk mengambil stok &amp; harga terbaru.
<br><a href="/">Coba lagi</a></div></body></html>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // file & API: langsung ke jaringan seperti biasa
  e.respondWith(fetch(e.request).catch(() =>
    new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
