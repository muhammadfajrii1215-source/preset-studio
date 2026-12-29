# Preset Studio Link Proxy (Cloudflare Worker)

A lightweight, hardened Cloudflare Worker that provides CORS-enabled endpoints for static deployments (GitHub Pages, Vercel, Cloudflare Pages):

- `GET /health` — Health check (`{ ok: true, service: "preset-studio-link-proxy" }`)
- `GET /api/link-preview?url=<encoded>` — Fetches metadata/thumbnail for Alight Motion share links
- `GET /api/link-download?url=<encoded>` — Streams `.zip` / `.amproj` / `.xml` preset packages from allowlisted hosts (max 256 MB)
- `GET /api/resolve-social?url=<encoded>` — Extracts Alight Motion / Google Drive preset links from TikTok & YouTube video pages (caption, bio, oEmbed, and public comments when available)

> **Local development (`http://localhost:5173`)**: you do **not** need this Worker locally — `apps/web/vite.config.ts` already provides equivalent `/__local/*` middleware for both `npm run dev` and `npm run preview`.

## Deploy Steps

1. Install dependencies / authenticate Wrangler:
   ```bash
   cd workers/link-proxy
   npx wrangler login
   npx wrangler deploy
   ```
2. Copy the deployed URL printed by Wrangler (e.g. `https://preset-studio-link-proxy.<your-subdomain>.workers.dev`).
3. Verify it responds:
   ```bash
   curl "https://preset-studio-link-proxy.<your-subdomain>.workers.dev/health"
   ```
4. Configure your frontend build environment variable:
   - GitHub Pages: **Settings → Secrets and variables → Actions → Variables → `VITE_LINK_PROXY_URL`**
   - Vercel / Cloudflare Pages: set **`VITE_LINK_PROXY_URL`** in Project Environment Variables

## Production Security Hardening

Update `wrangler.toml` before making your deployment public:

```toml
[vars]
ALLOWED_ORIGINS = "https://<your-username>.github.io,http://localhost:5173"
EXTRA_DOWNLOAD_HOSTS = ""
```

- **CORS Enforcement**: When `ALLOWED_ORIGINS` is set (not `*`), requests with disallowed `Origin` headers receive HTTP `403`.
- **Anti-SSRF**: Blocks `localhost`, `.local`, `.internal`, decimal/hex/octal IP shortcuts, IPv4 private/loopback/CGNAT/link-local/multicast ranges, and IPv4-mapped IPv6 (`::ffff:*`). Re-validates every redirect hop (max 6).
- **Download Allowlist**: `/api/link-download` only downloads from Alight Motion Firebase Storage, Google Drive, GitHub, Dropbox, MediaFire, plus any host explicitly added in `EXTRA_DOWNLOAD_HOSTS`.
