# Retail – ATS

Menarik seluruh produk dari Accurate Online (stok + harga) dan menghitung harga PL serta harga diskon
dengan koefisien (%) dan diskon (%) yang bisa diubah kapan saja.

## Menjalankan

Klik dua kali `start.bat`, atau:

```powershell
npm install   # sekali saja
npm start     # lalu buka http://localhost:3000
```

Saat pertama dijalankan, data produk otomatis ditarik dari Accurate (±1 menit untuk ±19.000 item).
Setelah itu klik **Tarik data Accurate** kapan pun perlu stok/harga terbaru.

## Dua mode tampilan

- **Cek cepat** (mode awal): ketik atau scan kode / sebagian nama produk. Panel kanan langsung menampilkan stok
  tersedia, stok fisik di tiap gudang, harga PL dasar, PL + koefisien, dan semua harga diskon. Pintasan: `F2` ke kotak
  cari, `↑`/`↓` pilih produk, `Enter` blok teks supaya scan berikutnya langsung menimpa, `Alt+1`–`Alt+5` salin harga,
  `Esc` hapus pencarian. Isi **Jumlah** untuk melihat total per tingkat harga; **Salin ringkasan** menyalin kode, stok
  per gudang, dan semua harga (siap ditempel ke WhatsApp).
- **Daftar harga**: tabel lengkap untuk admin (filter, isi PL manual, ekspor CSV), dengan kolom **Gudang** dan pilihan
  gudang: kolom Stok dan filter "Ada stok" mengikuti gudang yang dipilih.

## Stok live

Data hasil **Tarik data Accurate** adalah salinan pada jam tarikan, bukan real-time. Supaya stok yang dicek selalu
terbaru, setiap produk yang dibuka di **Cek cepat** ditanyakan langsung ke Accurate (1 permintaan `item/detail.do`;
tanda hijau "Live dari Accurate · jam"). Menggulir dengan ↑/↓ tidak memicu permintaan untuk tiap baris (jeda 350 ms), dan
produk yang sama tidak ditanya ulang dalam 20 detik, jadi batas API Accurate aman. Bila Accurate tidak merespons, layar
tetap menampilkan data tarikan terakhir dengan tombol "Coba lagi". Tarik data penuh cukup sekali sehari atau saat perlu.

## Stok per gudang

Accurate hanya memberi rincian gudang per item, jadi saat **Tarik data Accurate** server menanyakan rincian untuk
item yang punya stok saja (±2.400 item, ±2 menit setelah daftar item selesai). Angka per gudang adalah stok fisik;
angka "tersedia" sudah dikurangi pesanan penjualan, jadi jumlahnya bisa berbeda.

## Rumus harga

```
Harga PL (+koef)  = harga dasar × (1 + koefisien%)
Harga diskon      = (Harga PL (+koef) ÷ (1 + PPN%)) × (1 − diskon%)   → dibulatkan ke atas
```

- **Harga dasar** = harga PL manual, kalau tidak ada harga PL dari Excel (bila SKU-nya cocok dengan item Accurate).
  *Harga jual* di Accurate **tidak** dipakai; produk tanpa PL tampil "belum ada harga" sampai PL-nya diisi manual.
- Koefisien, Bagi PPN, pembulatan, dan 4 tingkat diskon (Standard / Max 1 / Max 2 / Khusus) diatur
  **per brand** di panel atas. Baris "Semua brand" menimpa semua brand sekaligus.
- Preset awal mengikuti rumus di `Harga PL + Disc November 2026.xlsx`
  (Schneider ×1,13 lalu 25/30/34%, FORT + kenaikan per baris lalu 15/20%, Vinsa/Legrand/Broco/Uticon ÷1,11, GAE 35/37,5/40%).
- Pengaturan tersimpan otomatis di `data/config.json`.

### Koefisien: dari mana angkanya

Urutan prioritas: **khusus produk** > **kategori** (aturan per lini) > **kolom "Kenaikan (%)" di Excel** > **angka brand**.

- Sheet **FORT** di file *Harga PL + Disc* punya koefisien per baris (kipas XF 20%, servo 10%, skun/aksesori kabel
  45–55%, dst.). Angka itu dipakai langsung; 15% di baris FORT (tab "per brand") hanya untuk item FORT yang tidak ada
  di Excel.
- Di **Cek cepat**, baris "Koefisien" di kartu harga punya tombol **Ubah**:
  - produk yang sudah punya kategori → ubah koef **semua produk di kategori itu** sekaligus, atau hanya produk ini;
  - produk yang belum punya kategori → **buat kategori** dari kata di nama produk (mis. `AC AXIAL BLOWER FAN`; jumlah
    dan contoh produk yang ikut tampil sebelum disimpan), atau hanya produk ini.
  Kategori baru memakai diskon brand-nya; nama, kata, dan diskonnya bisa diatur di **Koefisien & Diskon → Aturan per
  lini**. Koef khusus produk bisa dihapus lagi dari kotak yang sama.

## Aturan per lini produk

Brand yang punya banyak lini (saat ini **Schneider**, 33 aturan dari `List Discount November 2026 Revision 1.pdf`)
memakai kartu **Aturan per lini produk**. Tiap aturan punya koefisien, 4 diskon, **awalan kode**, dan **kata di nama**.
Item dicocokkan lewat awalan kode (diutamakan; yang terpanjang menang) atau kata di nama, jadi kode yang tidak
tertulis di PDF tetap dikenali dari keluarganya (mis. `LR2K` → awalan `LR2` → Contactor, koef 20%, diskon 40/45/–/46).
Aturan bertanda ✔ **Cek** adalah pemetaan tebakan. Item yang tidak cocok aturan mana pun memakai skema umum brand;
tombol "Lihat item tanpa aturan" menampilkannya.

## Harga PL manual

Kolom **Harga PL (dasar)** di tabel bisa diketik langsung (Tab/Enter untuk menyimpan, harga di baris itu langsung
dihitung ulang). Angka hijau di dalam kolom adalah harga PL dari Excel; tulisan oranye "isi PL" berarti belum ada PL.
Kosongkan kolom untuk kembali ke harga Excel. Prioritas: **manual > Excel**.

Untuk banyak item sekaligus: centang **Hanya tanpa harga dasar** → **Ekspor CSV** → isi kolom *Harga PL (dasar)* →
**Impor PL manual** (CSV/Excel dengan kolom "Kode" dan "Harga PL"; kode boleh `LR2K0303` atau `SE-LR2K0303`).
Kode yang tidak ditemukan atau cocok ke lebih dari satu item dilaporkan dan dilewati. Disimpan di `data/manual-pl.json`.

## PL tambahan: Price List resmi Schneider

File price list resmi Schneider Indonesia (kolom *Material Reference*, *Description*, *Price List*; mis.
`Schneider Indonesia Price List 2025 (Excel) No Password.xlsx`) diimpor lewat tombol yang sama, **Impor Excel PL**.
File ini dikenali otomatis dan disimpan terpisah (`data/pl-extra.json`), jadi tidak menimpa file *Harga PL + Disc*.
Harganya hanya mengisi item Schneider yang belum punya PL (prioritas: **manual > Harga PL + Disc > PL tambahan**).
Deskripsi dari price list juga dipakai untuk menebak lini produk bila nama item di Accurate kurang jelas, dan kategori
tambahan (C120/NG125, surge arrester, INS, GoMCCB, aksesori Masterpact, solid state relay, HMI, cam switch, dll.)
dimasukkan ke aturan per lini yang sudah ada tanpa mengubah koefisien dan diskonnya.

## Harga PL dari Excel

Tombol **Impor Excel PL** (atau `npm run import-pl -- "file.xlsx"`) membaca sheet Schneider, Vinsa, FORT,
Broco, Uticon, Legrand, GAE. SKU dicocokkan ke kode/nama item Accurate dan hanya diterima bila awalan nama
item sama dengan brand sheet-nya (SE = Schneider, FORT, GAE, VINSA, LEG = Legrand, BRO = Broco, UTI = Uticon).
Sheet **Supreme** tidak punya kolom SKU sehingga tidak bisa dicocokkan; PL item Supreme perlu diisi manual.

## Pasang sebagai aplikasi (HP & desktop)

Retail ATS bisa dipasang seperti aplikasi (PWA): ikon di layar utama, terbuka layar penuh tanpa bilah browser.
Syaratnya dibuka lewat HTTPS (`https://retailcash.atstekno.com`), bukan `http://`.

- **Android (Chrome/Edge)**: tombol **Pasang sebagai aplikasi** di halaman login / menu **Data**, atau menu ⋮ →
  **Instal aplikasi** / **Tambahkan ke layar utama**.
- **iPhone/iPad (Safari)**: tombol Bagikan → **Tambah ke Layar Utama**.
- **Windows (Chrome/Edge)**: ikon pasang di ujung kanan kolom alamat.

Service worker (`public/sw.js`) sengaja tidak menyimpan data di perangkat: stok & harga selalu diambil dari server dan
data yang wajib login tidak tertinggal di HP. Tanpa internet yang tampil hanya halaman "Tidak ada koneksi".
Manifest, ikon (`public/icons/`), `sw.js`, dan `pwa.js` bisa dibuka tanpa login karena browser mengambilnya tanpa cookie.

## Login & keamanan

Semua halaman dan data wajib login. Akun dikelola di PC server (tidak ada pendaftaran lewat web):

```powershell
npm run user -- add budi       # buat akun (password diketik tersembunyi, min. 10 karakter)
npm run user -- passwd budi    # ganti password; semua sesi lama akun itu otomatis keluar
npm run user -- remove budi    # hapus akun
npm run user -- list
```

- Password disimpan sebagai hash **scrypt** + salt (`data/users.json`), tidak pernah dalam bentuk asli.
- **Anti brute force**: 5 kali gagal dari satu IP dalam 15 menit → IP dikunci 15 menit; 10 kali gagal untuk satu
  username → username dikunci 15 menit. Kunci berlipat dua tiap terulang (maks. 24 jam). Selama terkunci, password
  benar pun ditolak. Setiap percobaan dijawab minimal 0,7 detik, dan username yang tidak ada diproses sama lamanya.
  Lewat Cloudflare, IP asli diambil dari `CF-Connecting-IP`. Semua percobaan dicatat di `data/auth.log`.
- Sesi: token acak 256-bit di cookie `HttpOnly`, `SameSite=Strict`, dan `Secure` + `__Host-` di HTTPS. Berlaku 30 hari,
  keluar otomatis bila 7 hari tidak dipakai. Server hanya menyimpan hash token (`data/sessions.json`).
- Anti CSRF (header khusus + cek Origin), Content-Security-Policy, X-Frame-Options, HSTS di HTTPS, batas ukuran upload
  (30 MB) & JSON, batas waktu koneksi, dan hanya file di `public/` yang bisa dibuka (tanpa file tersembunyi).

## Template impor PL manual

Untuk mengunduh template, buka **Data ▾ Unduh template PL manual**. File Excel itu berisi semua produk aktif. Produk yang
belum punya harga ada di atas, dan kolom *PL sekarang* menampilkan harga yang berlaku saat ini.

1. Isi kolom **Harga PL** dengan PL dasar (sebelum koefisien dan diskon). Baris yang dikosongkan dilewati.
2. Unggah lewat **Data ▾ Impor PL manual…**.

Kolom selain *Kode* dan *Harga PL* hanya berisi informasi. File impor buatan sendiri juga bisa dipakai, asal punya kolom
*Kode* dan *Harga PL* (CSV atau Excel).

Kedua menu impor saling menolak file yang salah: *Impor Excel PL* menolak file yang tidak memuat sheet harga PL yang
dikenali (termasuk file PL manual), dan *Impor PL manual* menolak file "Harga PL + Disc" atau Price List Schneider. Daftar
harga yang ada tidak diubah bila impor ditolak. Setiap kali *Impor Excel PL* berhasil, daftar sebelumnya disimpan ke
`data/pl.previous.json`.

## Ekspor semua harga ke Excel

```powershell
npm run export-harga        # -> exports/Harga Retail ATS <tanggal>.xlsx
```

Isinya empat sheet:
- **Harga**: semua produk yang punya PL, berisi PL dasar, koef dan asalnya, PL+koef, dan tiap tingkat diskon excl/incl PPN.
- **Tanpa harga**: produk aktif yang belum punya PL.
- **Skema diskon**: koef dan diskon per brand dan kategori.
- **Info**: tanggal data dan rumus.

Angkanya sama dengan aplikasi dan API, karena memakai `src/catalog.js` + `public/pricing.js`. Data diambil dari tarikan Accurate dan impor PL terakhir di `data/`. Server tidak perlu dimatikan. Folder `exports/` tidak ikut ke git.

## API harga (untuk sistem lain)

Sistem lain (toko online, kasir, spreadsheet, script) bisa menarik harga dan stok lewat `GET /api/v1/prices` memakai
API key. Hasilnya dihitung dengan rumus yang sama persis dengan aplikasi, karena `public/pricing.js` dipakai browser
dan server sekaligus. Dokumentasi lengkap: **[docs/API.md](docs/API.md)**.

```powershell
npm run apikey -- create toko-online   # buat key (tampil sekali, simpan baik-baik)
npm run apikey -- list                 # daftar key + terakhir dipakai
npm run apikey -- revoke toko-online   # cabut key (langsung berlaku, tanpa restart)
```

Key hanya bisa membaca harga & stok. Yang disimpan hanya hash-nya (`data/api-keys.json`). Batasnya 120 permintaan per
menit per key, IP dikunci setelah 10 kali key salah, dan semua permintaan dicatat di `data/api.log`.

## Kredensial

Disimpan di `.env` (API Token, Signature Secret, ID database). File ini tidak ikut ke git (`.gitignore`).
Jangan dibagikan. Bila token dibuat ulang di Accurate, ganti nilainya di `.env` lalu jalankan ulang server.
