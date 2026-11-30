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
  (Schneider ×1,13 lalu 25/30/34%, FORT +15% lalu 15/20%, Vinsa/Legrand/Broco/Uticon ÷1,11, GAE 35/37,5/40%).
- Pengaturan tersimpan otomatis di `data/config.json`.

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

## Harga PL dari Excel

Tombol **Impor Excel PL** (atau `npm run import-pl -- "file.xlsx"`) membaca sheet Schneider, Vinsa, FORT,
Broco, Uticon, Legrand, GAE. SKU dicocokkan ke kode/nama item Accurate dan hanya diterima bila awalan nama
item sama dengan brand sheet-nya (SE = Schneider, FORT, GAE, VINSA, LEG = Legrand, BRO = Broco, UTI = Uticon).
Sheet **Supreme** tidak punya kolom SKU sehingga tidak bisa dicocokkan; PL item Supreme perlu diisi manual.

## Kredensial

Disimpan di `.env` (API Token, Signature Secret, ID database). File ini tidak ikut ke git (`.gitignore`).
Jangan dibagikan. Bila token dibuat ulang di Accurate, ganti nilainya di `.env` lalu jalankan ulang server.
