# API Harga Retail ATS

API ini dipakai sistem lain (toko online, aplikasi kasir, spreadsheet, script) untuk **menarik harga** dari Retail ATS. Isinya PL dasar, PL + koefisien, dan harga per tingkat diskon (Standard, Max 1, Max 2, Khusus), excl. dan incl. PPN, ditambah stok.

Harganya dihitung dengan rumus yang **sama persis** dengan aplikasi web (file `public/pricing.js` dipakai bersama). Jadi angka di API selalu sama dengan yang tampil di Cek cepat. Kalau koefisien atau diskon diubah di aplikasi, API langsung ikut berubah.

- **Alamat dasar:** `https://retailcash.atstekno.com/api/v1`
- **Format:** JSON (UTF-8), mata uang Rupiah (IDR), angka tanpa pemisah ribuan
- **Sifat:** hanya membaca (GET). API ini tidak bisa mengubah data apa pun.

---

## 1. API key

### Membuat key (di PC server)

```powershell
npm run apikey -- create toko-online
```

Key langsung tampil **satu kali** dengan format `ats_` + 43 karakter. Simpan saat itu juga. Server hanya menyimpan hash-nya, jadi key yang hilang tidak bisa dilihat lagi. Kalau hilang, buat key baru lalu cabut yang lama.

Buat **satu key untuk setiap sistem pemakai** (misalnya `toko-online`, `kasir-cabang`, `sheet-marketing`). Dengan begitu satu key bisa dicabut tanpa mengganggu sistem lain, dan log menunjukkan siapa yang menarik data.

| Perintah | Fungsi |
| --- | --- |
| `npm run apikey -- create <nama>` | Buat key baru. Nama: 2–40 karakter, huruf kecil/angka/`.`/`-`/`_` |
| `npm run apikey -- list` | Daftar key, awalan key, kapan terakhir dipakai, dari IP mana, berapa kali |
| `npm run apikey -- revoke <nama>` | Cabut key. Langsung tidak berlaku, server **tidak** perlu di-restart |

### Mengirim key

Kirim key di header, dengan salah satu cara berikut:

```
Authorization: Bearer ats_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
```
X-API-Key: ats_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Key **tidak diterima di URL** (`?key=...`), karena URL tercatat di log Cloudflare dan riwayat browser.

### Aturan keamanan

- Pakai key hanya dari **server atau script**, jangan dari kode halaman web atau aplikasi HP yang bisa dibuka orang lain. API ini memang tidak mengizinkan pemanggilan langsung dari browser situs lain (tanpa CORS).
- Jangan simpan key di repository Git. Simpan di variabel lingkungan atau secret manager sistem pemakai.
- Key yang bocor: segera `revoke`, lalu `create` key baru.

---

## 2. Batas pemakaian

| Batas | Nilai |
| --- | --- |
| Permintaan per key | **120 per menit** (bisa diubah lewat `API_RATE_PER_MIN=...` di `.env`, lalu restart server) |
| Key salah dari satu IP | 10 kali dalam 15 menit → IP dikunci 15 menit (dikunci lagi = 2× lebih lama, maks. 24 jam) |
| Item per halaman | maks. 1.000 |
| Kode per permintaan `?code=` | maks. 200 |

Setiap respons yang berhasil membawa header berikut:

| Header | Arti |
| --- | --- |
| `X-RateLimit-Limit` | batas per menit |
| `X-RateLimit-Remaining` | sisa jatah menit ini |
| `X-RateLimit-Reset` | detik sampai jatah diisi ulang |

Kalau batas terlampaui, server membalas `429` dengan header `Retry-After` (dalam detik).

---

## 3. Endpoint

### `GET /api/v1/status`

Cek apakah key berlaku dan kapan data terakhir diperbarui.

```json
{
  "key": "toko-online",
  "syncedAt": "2026-11-30T06:21:06.214Z",
  "stockSyncedAt": "2026-11-30T06:22:49.832Z",
  "plImportedAt": "2026-12-08T03:04:02.915Z",
  "items": 18929,
  "itemsWithPrice": 5123
}
```

| Field | Arti |
| --- | --- |
| `key` | nama key yang dipakai |
| `syncedAt` | terakhir tarik item & stok dari Accurate (UTC) |
| `stockSyncedAt` | terakhir tarik stok per gudang |
| `plImportedAt` | terakhir impor Excel "Harga PL + Disc" |
| `items` | jumlah item di Accurate |
| `itemsWithPrice` | item yang punya harga PL (dari Excel, PL tambahan, atau isian manual) |

### `GET /api/v1/prices`

Daftar harga. Ada dua cara pakai:

**a) Cari berdasarkan kode** (paling umum untuk tarik harga):

```
GET /api/v1/prices?code=XF1222ABH,LC1D09M7,DOMF01102
```

Kode dicocokkan, berurutan, ke:
1. kode item Accurate persis (`FORT-XF1222ABH`, `SE-LC1D09M7`);
2. bila tidak ketemu: kode tanpa awalan brand, kode di awal nama item, atau kode di price list (`XF1222ABH`).

Huruf besar/kecil, spasi, `-`, dan `/` diabaikan. Satu kode bisa cocok ke lebih dari satu item. Contohnya `LC1D09M7` cocok ke `SE-LC1D09M7` dan `SE-LC1D09M7-DECA`, dan semuanya dikembalikan. Kode yang tidak ketemu masuk ke `notFound`.

**b) Ambil daftar** (untuk sinkron massal), dengan filter:

| Parameter | Contoh | Arti |
| --- | --- | --- |
| `brand` | `fort` | hanya satu brand (id dari `/api/v1/brands`) |
| `q` | `axial fan` | kata di kode/nama (semua kata harus ada) |
| `has_price` | `1` | hanya item yang punya harga PL. **Disarankan untuk tarik harga** |
| `in_stock` | `1` | hanya item dengan stok > 0 |
| `include_suspended` | `1` | ikutkan item yang dinonaktifkan di Accurate (default: tidak) |
| `page` | `2` | halaman, mulai dari 1 (default 1) |
| `limit` | `500` | item per halaman, 1–1000 (default 100) |

Semua filter bisa digabung, juga dengan `code`.

**Respons:**

```json
{
  "currency": "IDR",
  "ppnRate": 11,
  "syncedAt": "2026-11-30T06:21:06.214Z",
  "total": 1,
  "page": 1,
  "pages": 1,
  "limit": 100,
  "items": [
    {
      "id": 12345,
      "code": "FORT-XF1222ABH",
      "name": "FORT XF1222ABH, AC AXIAL BLOWER FAN 220V ...",
      "brand": "fort",
      "brandName": "FORT",
      "category": null,
      "plCode": "XF1222ABH",
      "stock": 12,
      "suspended": false,
      "hasPrice": true,
      "basePrice": 130000,
      "basePriceSource": "pl",
      "koef": 20,
      "koefSource": "excel",
      "ppnDivisor": 11,
      "plKoef": { "exclPpn": 140541, "inclPpn": 156001 },
      "tiers": [
        { "name": "Standard", "discount": 15, "exclPpn": 119459, "inclPpn": 132599 },
        { "name": "Max 1",    "discount": 20, "exclPpn": 112432, "inclPpn": 124800 },
        { "name": "Max 2",    "discount": null, "exclPpn": null, "inclPpn": null },
        { "name": "Khusus",   "discount": null, "exclPpn": null, "inclPpn": null }
      ]
    }
  ],
  "notFound": []
}
```

(Contoh `id`, `name`, dan `stock` di atas hanya ilustrasi. Angka harganya asli.)

**Arti field item:**

| Field | Arti |
| --- | --- |
| `id` | id item di Accurate (tetap, cocok untuk kunci sinkron) |
| `code` | kode item di Accurate |
| `name` | nama item di Accurate |
| `brand`, `brandName` | brand yang dipakai untuk skema harga |
| `category` | aturan lini / kategori diskon yang cocok, `null` bila memakai skema umum brand |
| `plCode` | kode di file price list (bisa beda dengan kode Accurate) |
| `stock` | stok tersedia (semua gudang) dari tarikan Accurate terakhir |
| `suspended` | item dinonaktifkan di Accurate |
| `hasPrice` | `false` = belum ada harga PL. Semua harga di bawahnya `null` |
| `basePrice` | **PL dasar** sebelum koefisien |
| `basePriceSource` | `pl` = Excel "Harga PL + Disc", `pl2` = PL tambahan (price list resmi Schneider), `manual` = diisi manual di aplikasi |
| `koef` | kenaikan PL dalam persen |
| `koefSource` | dari mana koefnya: `produk` (khusus produk ini) → `kategori` → `excel` (kolom Kenaikan, FORT) → `brand` |
| `ppnDivisor` | PPN (%) yang dikeluarkan dari PL sebelum diskon. `0` = PL brand ini sudah tanpa PPN |
| `plKoef` | PL + koefisien, tanpa PPN (`exclPpn`) dan dengan PPN 11% (`inclPpn`) |
| `tiers[]` | harga per tingkat diskon, urut sesuai `tierNames` |
| `tiers[].discount` | persen diskon. `null` = tingkat ini tidak dipakai untuk produk tersebut |
| `tiers[].exclPpn` | harga **tanpa PPN**. Ini angka utama, sama dengan tampilan "excl. PPN" di aplikasi |
| `tiers[].inclPpn` | `exclPpn × 1,11`, dibulatkan ke rupiah terdekat |

**Rumus** (untuk dicocokkan sendiri):

```
PL + koef      = basePrice × (1 + koef/100)
tanpa PPN      = (PL + koef) ÷ (1 + ppnDivisor/100)
harga tingkat  = bulatkan_ke_atas( tanpa PPN × (1 − discount/100), pembulatan brand )
incl PPN       = harga tingkat × 1,11
```

Pembulatan brand (`round` di `/api/v1/brands`): `0` = rupiah terdekat, `100` = ke atas ke ratusan, `1000` = ke atas ke ribuan.

### `GET /api/v1/brands`

Skema harga yang sedang berlaku: koefisien, PPN, pembulatan, dan diskon per brand serta per kategori (aturan lini).

```json
{
  "tierNames": ["Standard", "Max 1", "Max 2", "Khusus"],
  "ppnRate": 11,
  "brands": [
    {
      "id": "fort", "name": "FORT", "koef": 15, "ppnDivisor": 11, "round": 0,
      "discounts": [
        { "name": "Standard", "discount": 15 }, { "name": "Max 1", "discount": 20 },
        { "name": "Max 2", "discount": null }, { "name": "Khusus", "discount": null }
      ],
      "categories": []
    },
    {
      "id": "schneider", "name": "Schneider", "koef": 13, "ppnDivisor": 0, "round": 0,
      "discounts": [ "..." ],
      "categories": [
        { "id": "sch-contactor", "name": "Contactor TeSys + Overload + Aksesori", "koef": 20,
          "discounts": [ { "name": "Standard", "discount": 40 }, "..." ] }
      ]
    }
  ]
}
```

Angka `koef` di brand adalah nilai default. Harga final per produk tetap ambil dari `/api/v1/prices`, karena koef bisa ditimpa per kategori, per baris Excel, atau per produk.

---

## 4. Kode error

Semua error berbentuk `{ "error": "pesan" }`.

| Kode | Kapan |
| --- | --- |
| `400` | parameter salah (brand tidak dikenal, `code` kosong, lebih dari 200 kode) |
| `401` | key tidak dikirim, salah, atau sudah dicabut |
| `404` | endpoint tidak ada |
| `405` | metode selain GET/HEAD |
| `429` | batas per menit terlampaui, atau IP sedang dikunci karena terlalu banyak key salah. Tunggu sesuai `Retry-After` |
| `500` | kesalahan di server. Cek jendela server |

---

## 5. Contoh

### curl

```bash
curl -H "Authorization: Bearer $ATS_API_KEY" \
  "https://retailcash.atstekno.com/api/v1/prices?code=XF1222ABH,DOMF01102"
```

### PowerShell

```powershell
$h = @{ Authorization = "Bearer $env:ATS_API_KEY" }
$r = Invoke-RestMethod -Headers $h "https://retailcash.atstekno.com/api/v1/prices?code=XF1222ABH"
$r.items | ForEach-Object { "{0}  Standard {1}" -f $_.code, $_.tiers[0].exclPpn }
```

### JavaScript (Node 18+)

```js
const res = await fetch('https://retailcash.atstekno.com/api/v1/prices?code=XF1222ABH', {
  headers: { Authorization: `Bearer ${process.env.ATS_API_KEY}` },
});
if (!res.ok) throw new Error(`${res.status} ${(await res.json()).error}`);
const { items, notFound } = await res.json();
```

### Python

```python
import os, requests
r = requests.get(
    "https://retailcash.atstekno.com/api/v1/prices",
    params={"code": "XF1222ABH,DOMF01102"},
    headers={"Authorization": f"Bearer {os.environ['ATS_API_KEY']}"},
    timeout=30,
)
r.raise_for_status()
for it in r.json()["items"]:
    print(it["code"], it["tiers"][0]["exclPpn"])
```

### Tarik semua harga (sinkron massal)

```js
const all = [];
for (let page = 1; ; page++) {
  const r = await fetch(`https://retailcash.atstekno.com/api/v1/prices?has_price=1&limit=1000&page=${page}`,
    { headers: { Authorization: `Bearer ${process.env.ATS_API_KEY}` } });
  const d = await r.json();
  all.push(...d.items);
  if (page >= d.pages) break;
}
// ±5.100 item berharga = 6 permintaan
```

Sinkron massal cukup dijalankan beberapa kali sehari. Data stok di server diperbarui saat ada yang menekan "Tarik dari Accurate", dan harga berubah saat Excel PL diimpor atau koef/diskon diubah. Cek `syncedAt` dan `plImportedAt` di `/api/v1/status` untuk tahu apakah perlu tarik ulang.

---

## 6. Catatan untuk admin

- Setiap permintaan tercatat di `data/api.log`: waktu, IP, nama key, endpoint, hasil (`ok` / `bad-key` / `rate-limited`).
- Key tersimpan di `data/api-keys.json` (hanya hash). Statistik pemakaian ada di `data/api-usage.json`. Keduanya ada di folder `data/`, jadi tidak ikut ke Git.
- API ini tidak membuka data selain harga & stok: tidak ada akun login, token Accurate, atau pengaturan.
- Stok di API adalah stok dari tarikan terakhir. Untuk stok yang benar-benar saat ini, buka produknya di Cek cepat (aplikasi menanyakan langsung ke Accurate).
