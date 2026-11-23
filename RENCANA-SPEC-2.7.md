# Rencana spec 2.7 — radius per sudut dan card yang menimpa komponen di atasnya

Status: **selesai (fase 0–6)** · K1–K6 disetujui (rekomendasi) 2026-11-23 · core 31,0 / 32 KB · branch `feat/single-admin` · 2026-11-23 · core 30,6 / 32 KB

Tujuan:

1. Sudut sebuah komponen bisa dibulatkan **sebagian**, misalnya hanya bawah kiri dan bawah kanan. Saat ini
   `cornerRadius` selalu berlaku untuk keempat sudut.
2. Card yang menimpa bagian bawah komponen sebelumnya (pola hero + card di Smart Insight) cukup diatur dengan
   **satu prop**, tanpa spacer dan tanpa `spacing` negatif yang angkanya harus disamakan manual.

Semuanya **tambahan** (minor 2.7): tidak ada properti atau perilaku 2.6 yang berubah.

---

## 1. Kondisi sekarang

- `sharedStyle` (`src/core/style.ts:131`) mengubah `cornerRadius` menjadi `border-radius` untuk keempat sudut
  (ditambah `overflow: hidden`). Belum ada cara membulatkan sudut tertentu saja.
- Smart Insight membuat efek card menimpa hero dengan dua angka yang harus sama:

  ```
  top        (vstack, spacing: -96)        ← semua anak setelah anak pertama ditarik naik 96px
  ├─ hero    (latar teal)
  │   ├─ header
  │   ├─ illustrationBox → illustration
  │   └─ heroTail (spacer, height: 96)     ← memperpanjang latar teal 96px
  └─ cardBox → insightCard
  ```

  Kalau salah satu angka diubah tanpa yang lain, card menutupi image atau ada celah teal di bawah card. Node
  `top` dan `heroTail` juga hanya ada untuk trik ini.
- `zstack` tidak bisa menggantikannya: mode frame memakai ukuran tetap dan memotong isi, sedangkan mode tanpa
  frame meletakkan semua anak di tengah. Tidak ada mode yang tingginya mengikuti isi dan sekaligus menimpa
  sebagian komponen sebelumnya.
- Seeder template-service merilis template `seed/shared/*.json` **sekali saja**, hanya jika key-nya belum ada.
  Fixture yang diubah tidak otomatis memperbarui template di DB.

## 2. Model

### 2.1 Radius per sudut

Empat prop angka baru (px), berlaku untuk semua komponen seperti `cornerRadius`:

| Prop | Sudut |
|---|---|
| `cornerRadiusTopLeading` | kiri atas (kanan atas di RTL) |
| `cornerRadiusTopTrailing` | kanan atas |
| `cornerRadiusBottomLeading` | kiri bawah |
| `cornerRadiusBottomTrailing` | kanan bawah |

- Prop per sudut **mengalahkan** `cornerRadius` untuk sudut itu. Sudut yang tidak diisi memakai `cornerRadius`,
  atau 0 kalau `cornerRadius` juga tidak diisi.
- Contoh, hero yang hanya membulat di bawah:
  `{ "cornerRadiusBottomLeading": 24, "cornerRadiusBottomTrailing": 24 }`.
- Web: longhand logical CSS (`border-end-start-radius`, dan seterusnya), sehingga `leading` / `trailing` ikut
  arah teks. Ada sudut yang membulat berarti `overflow: hidden`, sama seperti `cornerRadius`.
- Native: SwiftUI `UnevenRoundedRectangle`, Compose `RoundedCornerShape(topStart, topEnd, bottomEnd, bottomStart)`,
  mPaaS `border-*-radius`. Semuanya menerima empat angka, jadi tidak perlu terjemahan.
- Nilai di luar 0–200, atau yang bukan angka, diabaikan (aturan prop yang tidak dikenal).

**Mengapa bukan `corners: 'bottom'`** (usulan di chat): client 2.6 tidak mengenal `corners`, tapi mengenal
`cornerRadius`. Template `cornerRadius: 24, corners: 'bottom'` akan tampil dengan **keempat sudut membulat** di
client lama, padahal desainnya sudut atas lurus. Dengan prop per sudut, client lama hanya menampilkan sudut
lancip, yaitu tampilan 2.6 hari ini. Lihat **K1**.

### 2.2 `overlap` — anak vstack menimpa anak sebelumnya

Prop angka baru (px) pada **anak langsung sebuah `vstack`**:

```json
{ "type": "vstack", "id": "cardBox", "props": { "overlap": 96, "paddingHorizontal": 20 }, "children": [ … ] }
```

Efeknya pada anak sebelumnya yang **tampil** (P) dan anak ini (C):

1. Latar P **diperpanjang** `overlap` px ke bawah: padding bawah P bertambah `overlap`. Isi P tidak bergeser.
2. C **naik** `overlap` px dan digambar di atas P. Jarak `spacing` vstack tetap dihitung dari tepi bawah P
   sebelum diperpanjang.
3. Tinggi C tetap mengikuti isinya. Komponen sesudah C ikut bergeser kalau C bertambah tinggi.

Hasilnya, tepi atas card selalu tepat di bawah isi hero (image + padding), berapa pun tinggi image, dan latar
teal selalu berakhir `overlap` px di bawah tepi atas card. Cukup satu angka.

Aturan tepi:

| Kasus | Perilaku |
|---|---|
| C adalah anak pertama, atau semua anak sebelumnya disembunyikan (`visibleWhen`) | `overlap` diabaikan |
| P disembunyikan | berlaku pada anak tampil sebelumnya, karena engine bekerja pada view yang dirender |
| `spacing` vstack negatif | `overlap` diabaikan (dua mekanisme penumpukan tidak digabung) + peringatan Studio |
| Induk bukan `vstack` (hstack, grid, card, list, …) | diabaikan + peringatan Studio. Lihat **K3** |
| P punya `height` tetap | tinggi P bertambah `overlap` (padding ditambahkan di luar tinggi isinya) |
| P atau C memakai `pin` | `overlap` diabaikan (pin sudah mengatur posisinya sendiri) |
| Nilai ≤ 0, di atas 400, atau bukan angka | diabaikan |

Web: di `VStackComponent.makeView`, untuk setiap C yang memiliki `overlap`, P mendapat
`padding-bottom: <padding bawah P> + overlap` dan C mendapat `margin-top: -overlap` serta `position: relative`
(supaya C digambar di atas P, sama dengan `overlapped()` 2.2). Tidak ada pengukuran DOM.

Native: Compose `Modifier.padding(bottom = …)` pada P, dan C ditempatkan dengan `Modifier.layout` yang
melaporkan tinggi berkurang `overlap`. SwiftUI: padding bawah pada P, dan `.padding(.top, -overlap)` pada C.
mPaaS: `padding-bottom` + `margin-top` negatif, seperti di web.

### 2.3 Smart Insight setelah migrasi

```
root (vstack, spacing: 0)
├─ hero    (latar teal)  → header, illustrationBox → illustration
├─ cardBox (overlap: 96) → insightCard
├─ section …
```

`top` dan `heroTail` dihapus. Hero tetap bersudut lurus, sesuai `template V1.jpeg` / `template V2.jpeg`. Sudut
yang membulat cukup diisi di Inspector kalau desainnya berubah.

## 3. Client lama (2.6) yang menerima template 2.7

| Fitur | Perilaku di client 2.6 |
|---|---|
| `cornerRadius*` per sudut | diabaikan: sudut lancip (kecuali `cornerRadius` juga diisi) |
| `overlap` | diabaikan: card berada **di bawah** hero, tidak menimpa. Tidak ada yang terpotong atau hilang |

Template Smart Insight yang dimigrasi tampil "card di bawah hero" di client 2.6. Lihat **K5**.

## 4. Perubahan per bagian

| Bagian | Isi |
|---|---|
| Spec | `SPEC_VERSION` 2.7; schema `nodeProps` + empat `cornerRadius*` (number 0–200) dan `overlap` (number 0–400); `spec/README.md` bagian "Corners and overlap (v2.7)"; fixture valid + invalid; service `SCHEMA_VERSION` / `ACCEPTED_VERSIONS` + "2.7", sinkron schema, `bootJar`, restart |
| Core | `style.ts`: radius per sudut di `sharedStyle`; `builtins.ts`: `overlap` di `VStackComponent` (gabung dengan `overlapped()`), termasuk aturan tepi di §2.2 |
| Adapter | tidak ada perubahan: keduanya hanya style di `RenderNode` |
| Studio | Inspector, grup Style: `cornerRadius` + baris "per sudut" (2×2, terlipat kalau kosong); grup Layout: `overlap`, hanya untuk anak vstack, dengan tip "menimpa komponen sebelumnya". Peringatan: `overlap` di luar vstack, pada anak pertama, dengan `spacing` negatif, atau dengan `pin`. DSL export / import ikut. Kanvas Studio: pilih card → band highlight tetap benar |
| Konten | kedua prop adalah style/layout, jadi value set 2.7 boleh menimpanya (aturan 2.6). Tidak ada perubahan kode |
| Template | `scripts/smart-insight-templates.mjs`: struktur §2.3, `schemaVersion` 2.7; fixture dibuat ulang. Rilis **versi 2** keempat template lewat API template (seeder tidak menimpa). Lihat **K4** |
| Tes | unit: radius per sudut (override, campuran, nilai salah, RTL); `overlap` (dasar, + spacing, P tersembunyi, anak pertama, spacing negatif, induk bukan vstack, P tinggi tetap, pin); parity tiga adapter; conformance Chromium ≡ WebKit (posisi card terhadap hero diukur), CSP ketat; Studio: inspector + peringatan; service menerima 2.7 |
| Dokumen | `spec/README.md`, `CHANGELOG.md`, `README.md`, `DESAIN-ARSITEKTUR-SDUI.md`, manual editor (resep "card menimpa hero"), catatan host native (pemetaan Compose / SwiftUI / mPaaS) |

## 5. Urutan kerja

| Fase | Isi |
|---|---|
| 0 | Commit rencana ini |
| 1 | Spec 2.7: schema, fixture, `SPEC_VERSION`, README, service menerima 2.7 (rebuild + restart) |
| 2 | Core: radius per sudut + `overlap`, unit test, size |
| 3 | Parity adapter + conformance (Chromium, WebKit, CSP) |
| 4 | Studio: Inspector, peringatan, DSL |
| 5 | Smart Insight: generator + fixture, rilis v2 keempat template (setelah dikonfirmasi) |
| 6 | Dokumen, CHANGELOG, semua tes, build `dist` |

## 6. Keputusan yang perlu dikonfirmasi

| | Pertanyaan | Usulan |
|---|---|---|
| K1 | Radius per sudut: empat prop angka, atau `corners: top/bottom/…` + `cornerRadius`? | **Empat prop angka.** Di client lama hasilnya sudut lancip, bukan sudut atas yang ikut membulat; selain itu langsung sesuai API native. Inspector tetap ringkas (2×2 terlipat) |
| K2 | `overlap` memperpanjang latar komponen sebelumnya, atau hanya menarik card naik (seperti `spacing` negatif per anak)? | **Memperpanjang.** Itu yang membuat satu angka cukup. Tanpa itu, spacer `heroTail` tetap dibutuhkan |
| K3 | `overlap` hanya untuk anak `vstack`? | **Ya.** `hstack` (menimpa ke kiri) belum ada kasusnya. `list` / `grid` tidak, karena barisnya berulang |
| K4 | Template Smart Insight: rilis v2 lewat API (halaman yang memakainya mendapat badge "update", alur K5 rencana Template/Konten), atau ubah seeder supaya menimpa? | **Rilis v2 lewat API.** Riwayat versi tetap jujur, dan halaman yang sudah ada tidak berubah tanpa diminta |
| K5 | Client 2.6 menampilkan card di bawah hero (tidak menimpa). Diterima? | **Ya.** Tidak ada yang rusak atau terpotong, hanya tampilannya lebih sederhana. Smart Insight di Android/iOS/mPaaS dibangun native, jadi yang terdampak hanya web dengan client lama |
| K6 | Batas nilai: radius 0–200, `overlap` 0–400? | **Ya.** Cukup untuk sudut pil dan hero tinggi, dan mencegah nilai salah ketik menutupi seluruh halaman |

## 7. Risiko

- **Native:** Smart Insight dibangun native di ketiga platform. Kalau host native membaca prop style dari JSON
  (pertanyaan terbuka sejak 2.6), keduanya harus diimplementasikan juga di sana. Pemetaannya ada di §2.1 dan
  §2.2, dan semuanya API standar.
- **`overflow: hidden`** pada komponen yang membulat bisa memotong shadow anak. Perilaku ini sama dengan
  `cornerRadius` hari ini, jadi tidak ada regresi.
- **Core size:** 30,6 / 32 KB. Perkiraan tambahan ±0,3 KB, masih di bawah batas.

## 8. Keputusan saat pengerjaan

- **D1 — migrasi dari rilis aktif, bukan dari fixture.** Di DB dev template Smart Insight sudah di v2–v4 (ada editan
  setelah seed), jadi versi baru dibuat dengan mengubah struktur rilis aktif (lepas `top`, hapus `heroTail`,
  `cardBox.overlap` = tinggi spacer lama). Hasil: smartInsightV1 v3, V1Cta v3, V2 v5, V2Cta v3. Halaman
  `insightKopi`, `promomwoovyjz`, `testPageV1` tetap di versi lama sampai di-update (alur K5 Template/Konten).
- **D2 — jarak card ke gambar 0.** Dulu `hero.spacing` 8 memberi jarak 8 px di atas spacer; sekarang card menempel
  tepat di bawah gambar, sesuai frame desain.
- **D3 — `schemaVersion` bukan isi.** App membandingkan halaman / template tanpa `schemaVersion`, supaya halaman 2.6
  yang tidak diubah tidak disimpan ulang dan template 2.6 yang tidak diubah tidak dirilis ulang hanya karena 2.7.
- **D4 — conformance** menambah `padding-bottom`, `margin-top` dan dua sudut logical ke style yang dibandingkan, plus
  test geometri per engine. CSP di Firefox tidak bisa dijalankan di mesin ini (browser belum terpasang).
