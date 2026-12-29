# Preset Studio

Editor preset **motion graphics & Alight Motion XML** berbasis **WebGL 2** dan **WebCodecs H.264/MP4** yang berjalan langsung di browser — tanpa upload video ke server dan tanpa watermark.

Dirancang dengan **dual-mode workflow** yang saling tersambung penuh:
- **Mode Simpel (`Preset Studio`)**: tempel link video TikTok/YouTube atau link Alight Motion, ganti foto dengan crop anti-gepeng, sembunyikan teks/watermark instruksi, lalu export MP4/WebM dalam hitungan klik.
- **Mode Editor Teknis**: workspace multi-panel ala After Effects (timeline keyframe, graph easing, effect controls, nested pre-comp, RAM preview, export lanjutan). Berpindah **Mode Simpel ↔ Editor Teknis** mempertahankan preset, media hasil crop, editan teks, maupun link yang sudah ditempel tanpa perlu salin ulang.

## Fitur Utama

- **Built-in Demo Preset (1-Klik)**: pengunjung bisa langsung mencoba engine WebGL 2, ganti foto, dan export tanpa perlu link eksternal.
- **Smart Social Link Resolver**: mengekstrak link Alight Motion / Google Drive dari caption, bio, oEmbed, dan komentar publik TikTok/YouTube (mendukung backend lokal Vite maupun Cloudflare Worker terpisah).
- **Lossless Dual-Mode Handoff**: proyek (XML terserialisasi), media asli/hasil crop, posisi playhead, dan link aktif langsung diteruskan saat berpindah antara Mode Simpel dan Editor Teknis.
- **WebGL 2 Compositor & Lazy Catalog**: katalog shader/efek (`effects-catalog.json`) dimuat secara async dari `public/` dan dipisahkan dari bundle JS utama.
- **Export Video di Browser**: WebCodecs H.264/AAC → MP4 dengan fallback `MediaRecorder` WebM otomatis untuk browser yang belum mendukung WebCodecs.
- **Crop Foto Anti-Gepeng & Galeri Lokal**: rasio aspek slot terdeteksi otomatis; proyek, font kustom, dan preview tersimpan lokal di IndexedDB.
- **Hardened Link Proxy Worker**: `workers/link-proxy` memvalidasi origin CORS, memblokir SSRF (loopback, private/CGNAT, IPv4-mapped IPv6, IP hex/octal/integer), dan membatasi host unduhan dengan allowlist.

## Arsitektur

```text
preset-studio/
├── packages/
│   ├── am-core/          # Parser & serializer XML, evaluator keyframe/easing/kamera, mutasi proyek
│   └── am-render/        # Engine WebGL 2, transpiler GLSL ES 1.00→3.00, rasterizer, audio, JS sandbox
├── apps/
│   └── web/              # React 19 + Vite (Mode Simpel + Editor Teknis + lazy effects-catalog.json)
└── workers/
    └── link-proxy/       # Cloudflare Worker: /api/link-preview, /api/link-download, /api/resolve-social
```

## Menjalankan Secara Lokal

Prasyarat: **Node.js 20+** (direkomendasikan 22+ / 24 LTS).

```bash
npm install
npm run dev
```

Buka `http://localhost:5173`. Middleware lokal di `apps/web/vite.config.ts` otomatis menyediakan `/__local/link-preview`, `/__local/link-download`, dan `/__local/resolve-social` pada `npm run dev` maupun `npm run preview`.

## Perintah Verifikasi

```bash
npm run typecheck   # Cek tipe TypeScript semua workspace
npm test            # Jalankan unit test (Vitest)
npm run build       # Build produksi semua workspace
```

## Deploy Produksi (Split-Host)

1. **Backend Proxy (Cloudflare Worker — gratis)**
   ```bash
   cd workers/link-proxy
   npx wrangler login
   npx wrangler deploy
   ```
   Sesuaikan `ALLOWED_ORIGINS` di `workers/link-proxy/wrangler.toml` ke domain frontend kamu. Detail lengkap ada di [workers/link-proxy/README.md](workers/link-proxy/README.md) dan [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

2. **Frontend Static (GitHub Pages / Vercel / Cloudflare Pages)**
   - Set environment/repository variable `VITE_LINK_PROXY_URL` ke URL Worker yang sudah di-deploy (tanpa trailing slash).
   - Workflow `.github/workflows/pages.yml` otomatis menjalankan `typecheck` + `test` sebelum build & deploy ke GitHub Pages.

## Atribusi & Lisensi

- Engine parser & WebGL 2 compositor dikembangkan di atas basis open-source **Overshoot (Web Motion)** dan referensi pemetaan format paket **AbsentMotion** (Apache-2.0).
- Pengembangan & kontribusi utama pada versi **Preset Studio** ini meliputi: UI Mode Simpel, Smart Social Link Resolver + port Cloudflare Worker `/api/resolve-social`, seamless dual-mode session handoff, lazy-loaded catalog & code-splitting, WebM export fallback, preset demo prosedural, serta hardening keamanan proxy & CI/CD.
- Kode aplikasi dilisensikan di bawah [MIT License](LICENSE).
