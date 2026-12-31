<p align="center">
  <img src="apps/web/public/logo.png" width="84" alt="Preset Studio Logo" />
</p>

# Preset Studio

Edit preset video **Alight Motion** langsung dari browser — pilih dari galeri preset siap pakai atau tempel link, ganti foto, atur timeline kalau perlu, lalu simpan jadi MP4 tanpa watermark.

**[Buka Preset Studio (Live)](https://muhammadfajrii1215-source.github.io/preset-studio/)**

---

## Fitur Utama

- **Galeri Preset Siap Pakai**: langsung pilih dari katalog server (`Cloudflare Worker + D1 + KV/R2`) lengkap dengan preview video & rasio (`9:16` / `1:1`) — repo GitHub tetap 100% bersih tanpa file `.mp4`!
- **Tempel Link atau Upload File**: dukung link video TikTok/YouTube yang ada presetnya, link Alight Motion, Google Drive, atau file `.xml` / `.amproj` / `.zip`.
- **Ganti Foto Anti-Gepeng**: foto otomatis disesuaikan rasio slot dan bisa di-crop sesuka hati.
- **2 Mode yang Saling Tersambung**:
  - **Mode Simpel**: edit cepat — ganti foto, sembunyikan teks instruksi/watermark, lalu export.
  - **Editor Teknis**: atur layer, keyframe, efek, dan timeline dengan tema *Nocturne Slate & Emerald*.
  - Pindah mode **tidak perlu salin link dua kali** — proyek dan fotomu langsung terbawa.
- **Pilihan Bahasa (ID / EN)**: tombol `ID | EN` di pojok atas.
- **Proses Lokal di Browser**: render MP4 (WebCodecs, dengan cadangan WebM) langsung di perangkatmu tanpa upload foto pribadi ke server.

---

## Cara Pakai Cepat

1. Buka **[Preset Studio](https://muhammadfajrii1215-source.github.io/preset-studio/)**.
2. Pilih preset langsung dari **Galeri Preset**, tempel link TikTok/Alight Motion, atau klik **Upload File**.
3. Ganti foto & rapikan teks di **Mode Simpel** (atau pindah ke **Editor Teknis** untuk kontrol penuh).
4. Klik **Render & Simpan MP4**.

---

## Cara Install & Menjalankan di Komputer Sendiri

### 1. Prasyarat
- **[Node.js](https://nodejs.org/) versi 20+** (cek dengan `node -v`)
- **[Git](https://git-scm.com/)** (cek dengan `git --version`)

### 2. Clone Repositori
```bash
git clone https://github.com/muhammadfajrii1215-source/preset-studio.git
cd preset-studio
```

### 3. Install Dependensi
```bash
npm install
```
*(Jalankan di folder utama `preset-studio` — semua workspace otomatis ikut terinstall.)*

### 4. Jalankan Server Pengembangan
```bash
npm run dev
```
Buka browser ke **`http://localhost:5173`**.  
> Server dev Vite otomatis menyediakan proxy lokal (`/api/resolve-social`, `/api/link-preview`, `/api/link-download`) sehingga fitur baca link TikTok/YouTube dan download preset Alight Motion langsung jalan tanpa konfigurasi tambahan.

### 5. Perintah Lain yang Berguna
```bash
npm run typecheck   # Cek error TypeScript
npm test            # Jalankan seluruh unit test (Vitest)
npm run build       # Build produksi (output di apps/web/dist)
```

### 6. Deploy ke Hosting Statis (Opsional)
Repo open-source ini sengaja **tidak menyimpan file video `.mp4` maupun paket preset kreator**. Untuk deployment produksi online:
- Set variabel environment `VITE_LINK_PROXY_URL` ke URL Cloudflare Worker kamu (`VITE_CATALOG_API_URL` opsional jika dipisah dari proxy).
- Worker melayani `/api/catalog` (Cloudflare D1), `/media/*` (KV atau R2 dengan HTTP `206` byte-range), `/api/resolve-social`, `/api/link-preview`, dan `/api/link-download`.
- Panduan lengkap arsitektur, skema D1, dan hardening keamanan ada di [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Teknologi

- **Frontend**: React 19, TypeScript, Vite
- **Render & Video**: WebGL 2, Web Audio, WebCodecs (H.264/AAC MP4) + `MediaRecorder` WebM fallback
- **Penyimpanan Lokal**: IndexedDB (cache galeri & proyek)

---

## Kredit & Lisensi

Mesin dasar pembaca file XML dan compositor WebGL 2 diadaptasi dari proyek open-source **Overshoot (Web Motion)** dan pemetaan paket dari **AbsentMotion** (Apache-2.0).

Pengembangan di **Preset Studio** ini menambahkan Mode Simpel, backend katalog & media terpisah (Cloudflare Worker + D1 + KV/R2-ready), sambungan state otomatis antara Mode Simpel ↔ Editor Teknis, pilihan bahasa Indonesia/Inggris, desain ulang tema Editor Teknis, pembaca link TikTok/YouTube (termasuk balasan komentar), cadangan export WebM, serta tampilan responsif mobile.

Kode dilisensikan di bawah [MIT License](LICENSE).
