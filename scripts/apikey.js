// Kelola API key untuk menarik harga (dijalankan di PC server). Dokumentasi API: docs/API.md
//   npm run apikey -- create <nama>   buat key baru (key ditampilkan SEKALI, simpan baik-baik)
//   npm run apikey -- list            daftar key + kapan terakhir dipakai
//   npm run apikey -- revoke <nama>   cabut key (langsung tidak berlaku, server tidak perlu di-restart)
import { loadKeys, saveKeys, newKey, validKeyName, readUsage } from '../src/apikeys.js';

const [cmd, rawName] = process.argv.slice(2);
const name = String(rawName ?? '').trim().toLowerCase();
const keys = [...loadKeys()];
const die = (m) => { console.error(m); process.exit(1); };

if (cmd === 'create') {
  if (!validKeyName(name)) die('Nama key 2–40 karakter: huruf kecil, angka, titik, minus, atau garis bawah. Contoh: npm run apikey -- create toko-online');
  if (keys.some((k) => k.name === name)) die(`Key "${name}" sudah ada. Cabut dulu (npm run apikey -- revoke ${name}) atau pakai nama lain.`);
  const { key, record } = newKey(name);
  saveKeys([...keys, record]);
  console.log(`\nAPI key "${name}" dibuat:\n\n  ${key}\n`);
  console.log('Simpan sekarang. Key ini TIDAK bisa ditampilkan lagi (yang disimpan hanya hash-nya).');
  console.log('Kirim di header:  Authorization: Bearer <key>   — jangan taruh di URL atau di kode halaman web.\n');
} else if (cmd === 'list') {
  if (!keys.length) { console.log('Belum ada API key. Buat: npm run apikey -- create <nama>'); process.exit(0); }
  const usage = readUsage();
  for (const k of keys) {
    const u = usage[k.id];
    console.log(`${k.name.padEnd(22)} ${k.prefix}…  dibuat ${k.createdAt.slice(0, 10)}  ` +
      (u?.lastUsedAt ? `terakhir dipakai ${u.lastUsedAt.slice(0, 16).replace('T', ' ')} UTC dari ${u.lastIp}, ${u.count}x` : 'belum pernah dipakai'));
  }
} else if (cmd === 'revoke') {
  const rest = keys.filter((k) => k.name !== name);
  if (rest.length === keys.length) die(`Key "${name}" tidak ada. Lihat daftar: npm run apikey -- list`);
  saveKeys(rest);
  console.log(`Key "${name}" dicabut. Permintaan dengan key itu langsung ditolak.`);
} else {
  console.log('Pemakaian:\n  npm run apikey -- create <nama>\n  npm run apikey -- list\n  npm run apikey -- revoke <nama>');
}
