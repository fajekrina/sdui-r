# Rencana demo — login nasabah, dashboard aktivitas, insight, dan feedback per user

Status: **selesai (fase 0–6) 2026-11-24** · feedback digabung ke demo-service · keputusan saat pengerjaan di §8 · branch `feat/single-admin`

Tujuan: alur uji coba ujung ke ujung yang memakai **semua yang ada di keempat template Smart Insight**:

```
login nasabah (app) → dashboard (app): pilih aktivitas simulasi → insight yang cocok muncul
  → buka insight (halaman SDUI, dibuat di tab Konten) → 👍 / 👎 → API → demo-service → DB
  → buka lagi → pilihan 👍 / 👎 sebelumnya tampil
```

Prinsip yang disepakati:

- Selain halaman insight, **semuanya halaman app**: login nasabah (baru, terpisah dari login Studio) dan dashboard.
- Layanan yang berkaitan dengan SDUI berdiri sendiri: **catalog-service**.
- Data nasabah dan aktivitasnya: **customer-service**.
- Semua layanan tiruan yang dipanggil dari halaman SDUI (feedback, deposito, listrik, …): **satu demo-service**.
- Katalog (api, source, screen, link, command; ke depan juga icon dan component) **disimpan di DB**, diisi lewat
  seeder. Setiap `api` di katalog **harus punya layanan yang benar-benar menjawabnya**.

---

## 1. Kondisi sekarang

| Hal | Sekarang |
|---|---|
| Login nasabah | web-bff punya `POST /bff/login` tanpa password (aktor `customer:<user>`, cookie `sdui_web_sess`, terpisah dari studio-bff). App belum punya halaman login nasabah |
| Dashboard | belum ada. `/` membuka `/s/merchant_demo/home` |
| `sendFeedback` | dipakai keempat template, tapi tidak ada endpoint-nya di mana pun. Tombol 👍/👎 sekarang gagal (fail closed) |
| Key halaman saat memanggil API | tidak dikirim. Engine hanya mengirim `X-Sdui-Merchant` |
| Vote lama saat halaman dibuka lagi | tidak bisa: state `feedback` template selalu mulai kosong, dan template tidak memuat data apa pun |
| Katalog request / link | di-hardcode di `app/*/src/sdui/config.ts` |
| Halaman Smart Insight | hanya data uji (e2e, draf). Belum ada konten layak untuk keempat template |

## 2. Yang harus dipakai dari template

| Bagian template | V1 | V1 + CTA | V2 | V2 + CTA |
|---|:-:|:-:|:-:|:-:|
| Tombol kembali `back` (`dismiss`) | ✓ | ✓ | ✓ | ✓ |
| Judul halaman, judul + deskripsi insight | ✓ | ✓ | ✓ | ✓ |
| Chart bar + sumber data + catatan chart | | | ✓ | ✓ |
| Section title + 3 kartu | ✓ | ✓ | ✓ | ✓ |
| Kartu bisa diketuk (chevron, action) | ✓ | | ✓ | |
| Feedback 👍/👎 (`sendFeedback`, state `feedback`, `feedbackThanks`, nonaktif saat pending) | ✓ | ✓ | ✓ | ✓ |
| Vote lama tampil saat dibuka lagi (baru, §4.5) | ✓ | ✓ | ✓ | ✓ |
| Footer CTA (`cta`, pin bawah) | | ✓ | | ✓ |

## 3. Skenario

### 3.1 Aktivitas simulasi → insight

Daftar aktivitas sama untuk semua nasabah. Di dashboard, nasabah mencentang aktivitas yang "terjadi"; pilihan
disimpan per nasabah di customer-service, dan insight yang cocok muncul.

| Aktivitas | Insight | Template |
|---|---|---|
| Belanja bulan ini lebih tinggi dari biasanya | `insightBelanja` | V1 |
| Deposito jatuh tempo | `insightDeposito` | V1 + CTA |
| Sering beli kopi bulan ini | `insightKopiBulanan` | V2 |
| Tagihan listrik naik | `insightListrik` | V2 + CTA |

### 3.2 Halaman insight (ruang `sdui`, dibuat lewat studio-bff seperti tab Konten)

| Halaman | Isi | Kartu | CTA | Data dari |
|---|---|---|---|---|
| `insightBelanja` (V1) | "Belanja Oktober Rp4,2 juta, naik 12%" | Kopi & kafe → `navigate insightKopiBulanan` · Listrik → `navigate insightListrik` · Tips anggaran → `openURL tipsAnggaran` | — | — |
| `insightDeposito` (V1 + CTA) | "Deposito Rp15 juta kamu sudah cair" | Pokok · Bunga · Tanggal cair (info) | "Perpanjang 6 bulan" → `api renewDeposit` → toast | demo-service |
| `insightKopiBulanan` (V2) | "Pembelian kopimu naik di April" | Kafe favorit → `openURL promoKopi` · Tips tumbler → `openURL tipsHemat` · Ringkasan belanja → `navigate insightBelanja` | — | chart `coffeeSpending` (demo-service) |
| `insightListrik` (V2 + CTA) | "Tagihan listrik naik 18%" | Rata-rata · Tertinggi · Perkiraan bulan depan (info) | "Aktifkan autodebet" → `api setAutodebit` → toast | chart `electricityBill` (demo-service) |

Kedua chart memakai tip yang mengikuti batang (spec 2.4).

### 3.3 Alur yang diuji

1. **andi** login → dashboard kosong → centang "Sering beli kopi" → insight Kopi muncul → buka → ketuk batang (tip)
   → 👍 → "Terima kasih" → kembali → dashboard menandai "Kamu suka".
2. **andi** buka lagi insight Kopi (aktivitas masih sama) → tombol 👍 tampil terpilih, 👎 tersembunyi (vote lama
   dari demo-service) → pilih ulang tidak bisa dari halaman ini, karena template menyembunyikan pilihan lain.
3. **andi** centang "Deposito jatuh tempo" → buka → "Perpanjang 6 bulan" (demo-service, toast) → 👎.
4. **sari** login → centang "Belanja tinggi" dan "Tagihan listrik naik" → `insightBelanja` → kartu "Listrik" →
   `insightListrik` → "Aktifkan autodebet" → 👍 → kembali, kembali → dashboard. Feedback sari terpisah dari andi.
5. **sari** → `insightBelanja` → kartu "Tips anggaran" membuka link dari katalog (tab baru).
6. **Hapus centang** aktivitas → insight-nya hilang dari dashboard; feedback lama tetap tersimpan, dan tampil lagi
   bila aktivitas itu dicentang kembali.
7. **Tanpa login**: `/dashboard` dan `/s/<insight>` mengarah ke `/login`; API tanpa sesi nasabah ditolak (401).

## 4. Arsitektur

```
app (React/Vue)
  /login ──────────────▶ web-bff POST /bff/login ─────────────▶ customer-service (cek password)
  /dashboard ──────────▶ web-bff GET/PUT /bff/activities ─────▶ customer-service (aktivitas per nasabah)
                         web-bff GET /bff/insights ───────────▶ customer-service + demo-service + catalog-service
  /s/<insight> ────────▶ web-bff GET /bff/catalog ────────────▶ catalog-service
     api / load ───────▶ web-bff /bff/api/{name} ─────────────▶ katalog: name → layanan + method + path
       + X-Sdui-Page                                             └─ sendFeedback, myFeedback, renewDeposit, setAutodebit,
                                                                    coffeeSpending, electricityBill → demo-service
Studio ────────────────▶ studio-bff GET /catalog ─────────────▶ catalog-service
```

Port: demo-service 8104 · catalog-service 8105 · customer-service 8106. Layanan dengan DB
(catalog, customer, demo) memakai H2 bersama (`AUTO_SERVER`), seperti template / value / delivery.

### 4.1 catalog-service (baru) — semua aset yang dinamai payload

Satu tabel `catalog_item`:

| Kolom | Isi |
|---|---|
| `type` | `api` · `source` · `screen` · `link` · `command` (ke depan: `icon`, `component`) |
| `name` | nama di payload (identifier), unik per `type` |
| `title`, `description` | label untuk Studio |
| `service` | untuk `api` / `source`: nama layanan yang dikenal web-bff (`demo`), **bukan URL** |
| `method`, `path` | untuk `api` / `source` |
| `url` | untuk `link`: https, domainnya harus ada di allow-list |
| `deprecated` | disembunyikan dari pilihan baru |

- Isi awal dari seeder (idempoten): api, source, screen (empat halaman demo + halaman lama yang dipakai `navigate`),
  link. Tipe `command` didukung kolom dan API-nya, tapi belum ada baris, karena belum ada template yang memakai
  command dan app web belum punya handler-nya.
- `GET /catalog?type=` untuk studio-bff dan web-bff.
- Integration test memanggil **setiap** `api` / `source` di katalog dan memastikan layanannya menjawab (syarat "api
  harus ada servicenya").

### 4.2 customer-service (baru)

| Tabel | Isi |
|---|---|
| `customer` | `id`, `name`, `password_hash` (seed: andi, sari; password `demo123`) |
| `activity` | `code`, `title`, `insight_page` (empat baris dari §3.1, sama untuk semua) |
| `customer_activity` | aktivitas yang sedang dicentang per nasabah |

API internal: `POST /login` (cek password), `GET /activities`, `GET/PUT /customers/{id}/activities`,
`GET /customers/{id}/insights` (halaman dari aktivitas yang dicentang).

### 4.3 demo-service (baru) — feedback dan semua domain tiruan untuk halaman SDUI

**Feedback**


- Tabel `insight_feedback(customer_id, page_key, vote, created_at, updated_at)`, unik per `(customer_id, page_key)`;
  `vote` hanya `like` · `dislike`.
- `POST /feedback` → upsert. `GET /feedback/{customer}/{page}` → `{ vote }` (kosong kalau belum).
  `GET /feedback/{customer}` → semua (untuk dashboard).
- Nasabah dan halaman selalu dari web-bff (sesi + `X-Sdui-Page`), tidak pernah dari body.

**Domain tiruan**

`POST /deposits/renew` (`renewDeposit`), `POST /bills/electricity/autodebit` (`setAutodebit`),
`GET /summaries/coffeeSpending`, `GET /summaries/electricityBill`. Jawaban tetap (deterministik) per nasabah;
autodebet dan perpanjangan dicatat di memori supaya pemanggilan kedua menjawab "sudah aktif".
summary-service yang lama tetap ada untuk halaman lama.

### 4.4 web-bff

- `POST /bff/login` → customer-service; sesi `customer:<id>`. Tamu tetap ada untuk halaman publik lama.
- `GET /bff/me`, `GET/PUT /bff/activities`, `GET /bff/insights` (halaman + vote).
- `GET /bff/catalog` (untuk engine): `{ requests: { name: { method } }, links: { name: url } }`.
- `/bff/api/{name}`: cari di katalog → forward ke layanan + path, dengan nasabah dan `X-Sdui-Page`. Nama yang tidak
  ada di katalog → 404. Handler `submitCheckout` lama tetap.

### 4.5 Template: vote lama tampil saat dibuka lagi

Keempat template mendapat versi baru (perubahan di template, bukan di halaman):

- `load: [{ "request": "myFeedback" }]` → `{ vote }` dari demo-service untuk halaman ini.
- state `feedback.initial` = `{{myFeedback.vote}}`. Karena `initial` dihitung ulang terhadap data sampai ada tap,
  tombol yang sudah dipilih langsung tampil terpilih dan yang lain tersembunyi.
- Generator, fixture, seed, dan rilis lewat API diperbarui (cara D1 spec 2.7: ubah rilis aktif, bukan menimpa).

### 4.6 App (React dan Vue, `src/sdui` + `src/api` tetap identik)

- `/login` (nasabah), `/dashboard` (centang aktivitas, kartu insight + vote), guard sesi nasabah, logout.
- `/s/:screen` untuk insight: perlu login; `getHeaders` menambah `X-Sdui-Page`; `ENDPOINTS` dan `LINKS` dari
  `/bff/catalog` saat engine dibuat. `ASSETS` tetap di app.
- Studio: `requests`, `sources`, `links`, `screens`, `commands` dari `studio-bff /catalog`, bukan dari `config.ts`.
- `/` → `/dashboard`. Halaman lama tetap bisa dibuka lewat alamatnya.

## 5. Keputusan

| | Keputusan |
|---|---|
| K1 | Key halaman lewat header **`X-Sdui-Page`** dari app (rekomendasi; tidak ada jawaban lain) |
| K2 | **customer-service baru**: nasabah + aktivitas simulasi yang menentukan insight |
| K3 | Dashboard dan login nasabah adalah **halaman app**; hanya insight yang SDUI |
| K4 | **catalog-service baru**, satu tabel dengan kolom `type` (api, source, screen, link, command; nanti icon, component) |
| K5 | Isi katalog **lewat seeder**. Setiap api harus punya layanan, dan dites |
| K6 | **Vote lama tampil** saat halaman dibuka lagi (template versi baru, §4.5) |
| K7 | Daftar aktivitas dan insight **sama untuk semua** nasabah |
| K8 | Halaman uji lama **dibiarkan** |
| K9 | Feedback dan layanan domain tiruan untuk halaman SDUI digabung di **demo-service**; catalog-service berdiri sendiri |

## 6. Urutan kerja

| Fase | Isi |
|---|---|
| 0 | Commit rencana ini |
| 1 | catalog-service (tabel, seeder, API) + studio-bff `/catalog` + web-bff `/bff/catalog` |
| 2 | customer-service, demo-service (feedback + domain tiruan); web-bff: login, aktivitas, insights, forward api via katalog, `X-Sdui-Page`; `dev-up.sh` / `dev-down.sh` |
| 3 | Template versi baru (`myFeedback` + state awal): generator, fixture, seed, rilis lewat API |
| 4 | App React + Vue: login, dashboard, guard, katalog dari BFF, `X-Sdui-Page`, Studio membaca katalog dari studio-bff |
| 5 | Konten: empat halaman dibuat dan diterbitkan lewat studio-bff (script disimpan) |
| 6 | Uji: IT tiap service (termasuk "setiap api di katalog dijawab"), test app, skenario 1–7 lewat API dan browser (Playwright, screenshot); dokumen |

## 7. Risiko

- **`dev-up.sh` punya perubahan lokal yang belum di-commit.** Tiga service baru dengan DB harus masuk ke daftar start
  berurutannya, jadi file itu ikut berubah (perubahan lokalnya dipertahankan).
- **Template berubah lagi** (versi baru keempatnya). Halaman yang ada tetap di versi lama sampai di-update.
- **Native:** `/bff/catalog`, `X-Sdui-Page`, dan `load` `myFeedback` juga harus dibuat di host Android/iOS/mPaaS kalau
  demo ini dibawa ke sana.
- Akun dan password demo hanya untuk uji coba.

## 8. Keputusan saat pengerjaan

- **D1 — port.** demo-service 8104, catalog-service 8105, customer-service 8106 (skema `DEMO`, `CAT`, `CUS` di H2
  bersama). Ketiganya masuk daftar start berurutan `dev-up.sh` (bersama perubahan start berurutan yang sebelumnya
  belum di-commit — di-commit terpisah).
- **D2 — `service` di katalog** adalah nama yang dipetakan web-bff (`demo`, `summary`, `web-bff`), divalidasi seeder;
  `submitCheckout` lama dijawab web-bff sendiri (`service: web-bff`). Sumber chart lama (`salesSummary`, …) juga lewat
  katalog; summary-service kini membaca merchant dari header `X-Sdui-Merchant` bila tidak ada di query.
- **D3 — layar di katalog** diisi seeder: empat insight demo + `home`, `seatSelection`, `checkout`. Studio menawarkan
  layar dari katalog, bukan lagi dari daftar halaman (halaman baru perlu ditambah ke seed agar bisa jadi tujuan).
- **D4 — `coffeeSpending`** dijawab demo-service (bentuknya sama dengan summary-service: `items`, `peak`, `note`),
  sehingga halaman lama `insightV2` tetap terbaca.
- **D5 — `/studio-bff/names`**, bukan `/studio-bff/catalog`, karena path itu sudah dipakai katalog template.
- **D6 — ilustrasi** digambar dengan Pillow (`scripts/demo-insight/illustrations.py`) dan diunggah sekali ke ruang
  `sdui`; ikon kartu memakai simbol bawaan (`systemName`).
- **D7 — teks dengan `**tebal**`** di deskripsi insight memakai `markup: true` (ketahuan dari screenshot pertama).
- **D8 — React 18 `inert`**: peringatan konsol saat tombol feedback lain menghilang; diperbaiki di adapter React package.
- **D9 — skenario bisa diulang**: vote dari run sebelumnya tetap ada (satu baris per nasabah per halaman), jadi
  skenario memeriksa keadaan setelah langkahnya, bukan mengharuskan kosong. Pemeriksaan "setiap api dijawab" memakai
  halaman `catalogProbe` agar tidak meninggalkan vote di halaman demo.
- **D10 — saat vote lama tiba**, tombol lain menghilang dengan transisi `fade` (load datang setelah render pertama).
  Diperiksa: tidak ada animasi yang tertahan.

Hasil: test service (catalog 3, customer 3, demo 4, web-bff 7, studio-bff 3) lulus; package 626 test; app React dan
Vue lulus; skenario 1–7 lewat API lulus; alur browser (Chromium) di React dan Vue lulus.
