// Kelola akun login Retail ATS (dijalankan di PC server).
//   npm run user -- add <nama>       buat akun baru (password diketik tersembunyi)
//   npm run user -- passwd <nama>    ganti password (semua sesi akun itu otomatis keluar)
//   npm run user -- remove <nama>    hapus akun
//   npm run user -- list             daftar akun
import { loadUsers, saveUsers, hashPassword, normUser, validUsername, MIN_PASSWORD } from '../src/auth.js';

const [cmd, rawName] = process.argv.slice(2);
const name = normUser(rawName);
const users = { ...loadUsers() };
const die = (m) => { console.error(m); process.exit(1); };

// baca password tanpa menampilkannya di layar
function askHidden(prompt) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) die('Jalankan perintah ini langsung di terminal (bukan lewat pipe).');
    stdout.write(prompt);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let pw = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); return resolve(pw); }
        if (c === '\u0003') { stdout.write('\n'); process.exit(130); } // Ctrl+C
        if (c === '\u007f' || c === '\b') { if (pw.length) { pw = pw.slice(0, -1); stdout.write('\b \b'); } continue; }
        if (c >= ' ') { pw += c; stdout.write('*'); }
      }
    };
    stdin.on('data', onData);
  });
}

async function newPassword() {
  for (;;) {
    const a = await askHidden(`Password baru (min. ${MIN_PASSWORD} karakter): `);
    if (a.length < MIN_PASSWORD) { console.log(`Terlalu pendek, minimal ${MIN_PASSWORD} karakter.`); continue; }
    if (a.toLowerCase().includes(name)) { console.log('Password tidak boleh memuat username.'); continue; }
    if (/^(.)\1+$/.test(a) || /^(0123456789|1234567890|password|qwerty)/i.test(a)) { console.log('Password terlalu mudah ditebak.'); continue; }
    const b = await askHidden('Ulangi password: ');
    if (a !== b) { console.log('Password tidak sama, ulangi.'); continue; }
    return a;
  }
}

if (cmd === 'list') {
  const list = Object.entries(users);
  if (!list.length) console.log('Belum ada akun.');
  for (const [u, v] of list) console.log(`${u.padEnd(20)} dibuat ${v.createdAt?.slice(0, 10) || '-'}  password diganti ${v.pwChangedAt ? new Date(v.pwChangedAt).toISOString().slice(0, 10) : '-'}`);
} else if (cmd === 'add') {
  if (!validUsername(name)) die('Username 3–32 karakter: huruf kecil, angka, titik, minus, atau garis bawah.');
  if (users[name]) die(`Akun "${name}" sudah ada. Pakai: npm run user -- passwd ${name}`);
  const pw = await newPassword();
  users[name] = { hash: hashPassword(pw), createdAt: new Date().toISOString(), pwChangedAt: Date.now() };
  saveUsers(users);
  console.log(`Akun "${name}" dibuat. Silakan login.`);
} else if (cmd === 'passwd') {
  if (!users[name]) die(`Akun "${name}" tidak ada.`);
  const pw = await newPassword();
  users[name] = { ...users[name], hash: hashPassword(pw), pwChangedAt: Date.now() };
  saveUsers(users);
  console.log(`Password "${name}" diganti. Semua sesi lama akun ini otomatis keluar.`);
} else if (cmd === 'remove') {
  if (!users[name]) die(`Akun "${name}" tidak ada.`);
  delete users[name];
  saveUsers(users);
  console.log(`Akun "${name}" dihapus (sesinya otomatis tidak berlaku).`);
} else {
  console.log('Pemakaian: npm run user -- add|passwd|remove <nama>   atau   npm run user -- list');
}
