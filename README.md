<p align="center">
  <img src="apps/web/public/logo.png" width="84" alt="Preset Studio Logo" />
</p>

# Preset Studio

Edit preset video **Alight Motion** langsung dari browser — tinggal ganti foto, rapikan teks, atur timeline kalau perlu, lalu simpan jadi MP4 tanpa watermark.

**[Coba Langsung (Live Demo)](https://muhammadfajrii1215-source.github.io/preset-studio/)**

---

## Apa yang Bisa Dilakukan?

- **Tinggal Tempel Link**: masukkan link video TikTok/YouTube yang ada presetnya, link Alight Motion, atau upload file `.xml` / `.amproj` / `.zip`.
- **Ganti Foto Anti-Gepeng**: foto otomatis disesuaikan rasio slotnya dan bisa di-crop sesuka hati.
- **2 Mode yang Saling Tersambung**:
  - **Mode Simpel**: cocok untuk edit cepat — ganti foto, sembunyikan teks instruksi/watermark, lalu export.
  - **Editor Teknis**: buat yang mau ngoprek layer, keyframe, efek, dan timeline dengan tampilan studio modern *Nocturne Slate & Emerald*.
  - Pindah dari Mode Simpel ke Editor Teknis (atau sebaliknya) **tidak perlu salin link dua kali** — proyek dan fotomu langsung terbawa.
- **Pilih Bahasa (ID / EN)**: ubah bahasa aplikasi kapan saja lewat tombol `ID | EN` di pojok atas.
- **Preset Demo Bawaan**: tekan **Coba Demo** kalau mau langsung mencoba tanpa punya link preset.
- **Langsung Jalan di Browser**: video diproses di perangkatmu sendiri (MP4, dengan cadangan WebM untuk browser yang belum mendukung), jadi tidak perlu upload video pribadi ke server.

## Cara Pakai Singkat

1. Buka **[Preset Studio](https://muhammadfajrii1215-source.github.io/preset-studio/)**.
2. Tekan **Coba Demo**, tempel link preset, atau upload file `.amproj` / `.xml`.
3. Ganti foto & rapikan teks di **Mode Simpel** (atau buka **Editor Teknis** untuk kontrol penuh), lalu klik **Render & Simpan MP4**.

## Menjalankan di Komputer Sendiri

Pastikan sudah terpasang **Node.js 20+**.

```bash
npm install
npm run dev
```

Buka `http://localhost:5173`. Server lokal Vite otomatis membantu membaca link TikTok/YouTube dan mengunduh preset saat pengembangan.

Untuk menjalankan test dan build:

```bash
npm test
npm run build
```

## Teknologi yang Dipakai

- **Frontend**: React 19, TypeScript, Vite
- **Mesin Render & Video**: WebGL 2, Web Audio, WebCodecs (H.264/AAC MP4) + `MediaRecorder` WebM fallback
- **Proxy Link (Opsional untuk hosting statis)**: Cloudflare Workers ([panduan deploy](docs/DEPLOYMENT.md))

---

## Kredit & Lisensi

Mesin dasar pembaca file XML dan compositor WebGL 2 diadaptasi dari proyek open-source **Overshoot (Web Motion)** dan pemetaan paket dari **AbsentMotion** (Apache-2.0).

Pengembangan di versi **Preset Studio** ini menambahkan Mode Simpel, pembaca link TikTok/YouTube di Cloudflare Worker, sambungan state otomatis antara Mode Simpel ↔ Editor Teknis, pilihan bahasa Indonesia/Inggris, desain ulang tema Editor Teknis, preset demo bawaan, cadangan export WebM, serta perapihan untuk deploy publik.

Kode dilisensikan di bawah [MIT License](LICENSE).
