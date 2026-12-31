# Preset Studio — Deployment, Proxy, & Operations Guide

Panduan menjalankan Preset Studio secara lokal, men-deploy **Cloudflare Worker Link Proxy** (termasuk endpoint `/api/resolve-social` untuk link TikTok/YouTube), dan mengaktifkan **GitHub Pages CI/CD**.

---

## 1. Pengembangan Lokal

### Prasyarat
- **Node.js 20+** (direkomendasikan 22+ / 24 LTS) dan `npm`
- Browser dengan **WebGL 2** (Chrome / Edge terbaru direkomendasikan untuk WebCodecs H.264/AAC → MP4)

### Menjalankan
```sh
npm install
npm run build
npm run dev
```

Vite berjalan di `http://localhost:5173` dan menyediakan middleware lokal di `apps/web/vite.config.ts` untuk `npm run dev` **dan** `npm run preview`:
- `/__local/link-preview?url=...` — preview metadata share link Alight Motion
- `/__local/link-download?url=...` — download stream `.zip`/`.amproj`/`.xml` dengan validasi anti-SSRF
- `/__local/resolve-social?url=...` — ekstraksi link preset dari video TikTok/YouTube (caption, bio, oEmbed, komentar publik)

---

## 2. Deploy Cloudflare Worker Link Proxy (`workers/link-proxy`)

Hosting statis (GitHub Pages / Vercel / Cloudflare Pages) tidak bisa langsung fetch HTML TikTok, `alightcreative.com/am/share/...`, atau file tanpa CORS. Deploy Worker stateless di `workers/link-proxy/` agar semua fitur link berjalan 24/7 (free tier Cloudflare: 100.000 request/hari).

### 2.1 Deploy
```sh
cd workers/link-proxy
npx wrangler login
npx wrangler deploy
```

Wrangler akan mencetak URL Worker, contohnya:
`https://preset-studio-link-proxy.<subdomain>.workers.dev`

### 2.2 Verifikasi
```sh
curl -i "https://preset-studio-link-proxy.<subdomain>.workers.dev/health"
```
Output yang diharapkan: `{ "ok": true, "service": "preset-studio-link-proxy" }`.

### 2.3 Hardening Keamanan
Ubah `workers/link-proxy/wrangler.toml` sebelum rilis publik:

```toml
name = "preset-studio-link-proxy"
main = "worker.js"
compatibility_date = "2025-01-01"

[vars]
ALLOWED_ORIGINS = "https://<username>.github.io,http://localhost:5173"
EXTRA_DOWNLOAD_HOSTS = ""
```

- **CORS Enforcement**: origin kosong maupun di luar `ALLOWED_ORIGINS` ditolak dengan HTTP `403` pada seluruh endpoint proxy (`/api/link-preview`, `/api/link-download`, `/api/resolve-social`).
- **Rate Limiting & Edge Caching**: batas per IP (`30 req/menit` untuk resolve-social, `20 req/menit` untuk download), serta `caches.default` untuk katalog, preview, resolve-social, dan media.
- **Catalog & Media Storage (Terpisah dari Repo GitHub)**:
  - `schema.sql` untuk **Cloudflare D1** (`GET /api/catalog`, `GET /api/presets/:slug`).
  - Media (`cover.webp`, `preview.mp4`) disimpan di **Cloudflare KV** (`MEDIA_KV`) atau **R2** (`MEDIA_BUCKET` — tinggal aktifkan di `wrangler.toml`) dan di-stream melalui `GET /media/<key>` dengan dukungan penuh **HTTP `206` byte-range** dan `Cache-Control: immutable`.
  - Endpoint admin (`POST /api/admin/presets`, `DELETE /api/admin/presets/:slug`) dilindungi secret `ADMIN_API_KEY` (`wrangler secret put ADMIN_API_KEY`).
- **Download Allowlist**: `/api/link-download` hanya mengizinkan Alight Motion Firebase Storage, Google Drive, GitHub, Dropbox, MediaFire, serta host tambahan di `EXTRA_DOWNLOAD_HOSTS`.
- **Anti-SSRF**: memblokir loopback, IP privat/CGNAT/link-local/multicast, IPv4-mapped IPv6 (`::ffff:*`), serta format IP integer/hex/octal di setiap hop redirect (maks 6 hop).

---

## 3. Deploy Frontend ke GitHub Pages (CI/CD)

Workflow `.github/workflows/pages.yml` berjalan otomatis pada push ke branch `main` atau `master` (dan `workflow_dispatch`):
1. Job `verify` menjalankan `npm run typecheck` dan `npm test`.
2. Job `build` mem-build `@web-motion/am-core`, `@web-motion/am-render`, lalu `@web-motion/web` dengan `VITE_LINK_PROXY_URL`.
3. Job `deploy` mempublikasikan `apps/web/dist` ke GitHub Pages.

### Konfigurasi Variable
1. Buka **Settings → Pages → Source: GitHub Actions**.
2. Buka **Settings → Secrets and variables → Actions → Variables → New repository variable**:
   - **Name**: `VITE_LINK_PROXY_URL`
   - **Value**: `https://preset-studio-link-proxy.<subdomain>.workers.dev` (tanpa trailing slash)
3. Jalankan workflow **Deploy Preset Studio to Pages**.

> Pengunjung juga dapat menimpa URL proxy langsung dari UI aplikasi (Mode Simpel maupun modal Open Link).

---

## 4. Troubleshooting

| Gejala | Penyebab Umum | Solusi |
| --- | --- | --- |
| **Link TikTok/AM gagal di hosting statis** | `VITE_LINK_PROXY_URL` belum diisi saat build atau Worker belum di-deploy. | Set `VITE_LINK_PROXY_URL`, jalankan ulang workflow deploy, lalu hard refresh (`Ctrl+Shift+R`). |
| **HTTP 403 dari Worker** | Domain frontend tidak ada di `ALLOWED_ORIGINS` atau host download di luar allowlist. | Perbarui `ALLOWED_ORIGINS` / `EXTRA_DOWNLOAD_HOSTS` di `wrangler.toml`, lalu `npx wrangler deploy`. |
| **Komentar TikTok kosong di server cloud** | TikTok membatasi `api/comment/list` untuk IP datacenter. | Caption/oEmbed tetap dicek otomatis; untuk komentar yang dibatasi, user bisa salin teks komentar kreator lalu tempel di kolom input. |
| **WebCodecs MP4 tidak tersedia** | Browser belum mendukung `VideoEncoder` H.264 (mis. Firefox / Safari lama). | Mode Simpel otomatis beralih ke fallback **Simpan Video (WebM)**, atau gunakan Chrome/Edge terbaru untuk MP4. |
