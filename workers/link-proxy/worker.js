/**
 * Preset Studio Link Proxy — Cloudflare Worker
 *
 * Provides CORS-enabled endpoints so static deployments (GitHub Pages, Vercel,
 * Cloudflare Pages) can:
 *   - GET /health
 *   - GET /api/link-preview?url=<encoded>
 *   - GET /api/link-download?url=<encoded>
 *   - GET /api/resolve-social?url=<encoded>
 *
 * Security hardening:
 *   - Strict HTTPS (port 443), no credentials, no fragments
 *   - Blocks loopback, private, CGNAT, link-local, multicast, IPv4-mapped IPv6,
 *     and non-canonical integer/hex/octal IP representations
 *   - Download host allowlist (Alight Creative Firebase Storage, Google Drive,
 *     GitHub Raw/Releases, Dropbox, MediaFire + optional env.EXTRA_DOWNLOAD_HOSTS)
 *   - Strict Origin validation when ALLOWED_ORIGINS is not "*"
 *   - Re-validates every redirect hop (max 6 hops)
 */

const ALIGHT_STORAGE_HOST = 'firebasestorage.googleapis.com';
const ALIGHT_STORAGE_ROOT = '/v0/b/alight-creative.appspot.com/o/';
const ALIGHT_ID_SRC = '[A-Za-z0-9_-]{1,128}';
const ALIGHT_SHARE_PATH_RE = new RegExp(`^/am/(share/u/${ALIGHT_ID_SRC}/p/${ALIGHT_ID_SRC})/?$`);
const ALIGHT_SHORT_PATH_RE = /^\/[A-Za-z0-9_-]{1,256}\/?$/;
const ALIGHT_ARCHIVE_PATH_RE = new RegExp(
  `^${ALIGHT_STORAGE_ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}share%2Fu%2F${ALIGHT_ID_SRC}%2Fp%2F${ALIGHT_ID_SRC}%2Fprojectfiles\\.zip$`,
);
const ALIGHT_THUMB_NAME_RE = /^thumb-(?:tiny|small|med|large)\.(?:jpg|jpeg|png|webp)$/i;
const ALIGHT_THUMB_TOKEN_RE = /^token=[a-fA-F0-9-]{36}$/;

const META_TAG_RE = /<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const ATTR_RE = /([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const ENTITY_RE = /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|quot|apos|lt|gt|nbsp);/gi;
const AM_COMMENT_RE = /amVersionString=([^\s>]+)|maxFFVer=(\d+)/g;

const MAX_SHARE_HTML_BYTES = 128 * 1024;
const MAX_SOCIAL_HTML_BYTES = 2 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const PROXY_USER_AGENT = 'PresetStudio-LinkProxy/1.0';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SOCIAL_ALLOWED_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vt.tiktok.com',
  'vm.tiktok.com',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

const DEFAULT_DOWNLOAD_ALLOWED_EXACT = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
  'raw.githubusercontent.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'dropbox.com',
  'www.dropbox.com',
  'dl.dropboxusercontent.com',
  'mediafire.com',
  'www.mediafire.com',
]);

const DEFAULT_DOWNLOAD_ALLOWED_SUFFIXES = [
  '.googleusercontent.com',
  '.dropboxusercontent.com',
  '.mediafire.com',
];

const PRESET_URL_IN_TEXT_RE =
  /(?:https?:\/\/[^\s"'<>\\]+|(?:www\.)?(?:alightcreative\.com\/am\/share\/[^\s"'<>\\]+|alight\.link\/[^\s"'<>\\]+|alight\.page\.link\/[^\s"'<>\\]+|drive\.google\.com\/file\/d\/[^\s"'<>\\]+))/gi;
const GDRIVE_FILE_PATH_RE = /^\/file\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/i;

function getAllowedOrigins(env) {
  const raw = (env?.ALLOWED_ORIGINS || '*').trim();
  if (raw === '*' || raw === '') return null;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function isOriginAllowed(request, env, requireOriginHeader = false) {
  const allowedList = getAllowedOrigins(env);
  if (!allowedList) return true;
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  if (!origin) return !requireOriginHeader;
  return allowedList.includes(origin);
}

// Per-isolate sliding-window rate limiter (defense-in-depth alongside Cloudflare WAF)
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateBuckets = new Map();

function checkRateLimit(request, bucketName, maxRequests) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const key = `${bucketName}:${ip}`;
  let entry = rateBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateBuckets.set(key, entry);
    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now >= v.resetAt) rateBuckets.delete(k);
      }
    }
    return { allowed: true, remaining: maxRequests - 1 };
  }
  entry.count += 1;
  if (entry.count > maxRequests) {
    return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, remaining: maxRequests - entry.count };
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  if (ba.length !== bb.length || ba.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function isAdminAuthorized(request, env) {
  const expected = (env?.ADMIN_API_KEY || '').trim();
  if (!expected) return { ok: false, status: 503, error: 'Admin API is not configured.' };
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !timingSafeEqualStr(token, expected)) {
    return { ok: false, status: 401, error: 'Unauthorized.' };
  }
  return { ok: true };
}

const MEDIA_KEY_RE = /^presets\/[a-z0-9_-]+\/(?:cover\.webp|cover\.jpg|preview\.mp4|preview\.av1\.mp4|scene\.xml)$/i;

function guessMediaContentType(key) {
  const lower = key.toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.xml')) return 'application/xml; charset=utf-8';
  return 'application/octet-stream';
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return null;
  const spec = rangeHeader.slice(6).split(',')[0].trim();
  const m = /^(\d*)-(\d*)$/.exec(spec);
  if (!m) return null;
  let start;
  let end;
  if (m[1] === '' && m[2] === '') return null;
  if (m[1] === '') {
    const suffix = Number.parseInt(m[2], 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(m[1], 10);
    end = m[2] === '' ? totalSize - 1 : Number.parseInt(m[2], 10);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, totalSize - 1), invalid: false };
}

function mapCatalogRow(row, workerOrigin) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    creatorHandle: row.creator_handle,
    tiktokUrl: row.tiktok_url || undefined,
    sourceUrl: row.source_am_url,
    sourceName: row.source_name,
    aspectLabel: row.aspect_ratio,
    photoSlotCount: Number(row.photo_slot_count),
    durationMs: Number(row.duration_ms),
    sceneCount: Number(row.scene_count),
    hasAudio: Boolean(row.has_audio),
    posterDataUrl: `${workerOrigin}/media/${row.cover_key}?v=${Number(row.updated_at || row.created_at || 1)}`,
    previewVideoUrl: `${workerOrigin}/media/${row.preview_key}?v=${Number(row.updated_at || row.created_at || 1)}`,
    likeCount: Number(row.like_count || 0),
    createdAt: Number(row.created_at),
    lastUsedAt: Number(row.updated_at),
    isBuiltIn: true,
    favorite: false,
  };
}

const VOTER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

async function computeVoterHash(request) {
  const voterHeader = (request.headers.get('X-Voter-Id') || '').trim();
  const rawIdentity = VOTER_ID_RE.test(voterHeader)
    ? `vid:${voterHeader}`
    : `ip:${request.headers.get('CF-Connecting-IP') || 'anon'}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawIdentity));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function corsHeaders(request, env) {
  const allowedList = getAllowedOrigins(env);
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  const headers = {
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range, X-Voter-Id',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Disposition, Accept-Ranges, X-Resolved-Url',
    Vary: 'Origin',
  };
  if (!allowedList) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && allowedList.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(payload, status, request, env) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

function isPrivateIpv4Octets(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrLocalHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block pure decimal integer or hex IP shorthand (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  // Block IPv6 loopback, unspecified, link-local, ULA, and IPv4-mapped forms
  if (
    host === '::1' ||
    host === '::' ||
    host === '0:0:0:0:0:0:0:1' ||
    host === '0:0:0:0:0:0:0:0' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  const mappedMatch = /^(?:0*:)*ffff:(.+)$/i.exec(host);
  if (mappedMatch) {
    const tail = mappedMatch[1];
    const dotted = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tail);
    if (dotted) {
      return isPrivateIpv4Octets(Number(dotted[1]), Number(dotted[2]));
    }
    const hexPair = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
    if (hexPair) {
      const hi = Number.parseInt(hexPair[1], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
    return true;
  }

  // Reject any remaining raw IPv6 literal with colons if not explicitly public
  if (host.includes(':')) {
    return true;
  }

  // Check dotted IPv4 (and reject hex/octal octets)
  const parts = host.split('.');
  if (parts.length === 4 && parts.every((p) => /^(?:0x[0-9a-f]+|\d+)$/i.test(p))) {
    if (parts.some((p) => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) {
      return true;
    }
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    return isPrivateIpv4Octets(a, b);
  }

  return false;
}

function isStandardPublicHttps(url) {
  return (
    url.protocol === 'https:' &&
    (url.port === '' || url.port === '443') &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !isPrivateOrLocalHostname(url.hostname)
  );
}

function isAllowedDownloadHost(url, env) {
  if (!isStandardPublicHttps(url)) return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (DEFAULT_DOWNLOAD_ALLOWED_EXACT.has(host)) return true;
  if (DEFAULT_DOWNLOAD_ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  const extraRaw = (env?.EXTRA_DOWNLOAD_HOSTS || '').trim();
  if (extraRaw) {
    const extras = extraRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    for (const entry of extras) {
      if (entry.startsWith('*.')) {
        const suffix = entry.slice(1);
        if (host.endsWith(suffix)) return true;
      } else if (host === entry) {
        return true;
      }
    }
  }
  return false;
}

function isAllowedSocialUrl(url) {
  return isStandardPublicHttps(url) && SOCIAL_ALLOWED_HOSTS.has(url.hostname.toLowerCase());
}

function isAlightShareUrl(url) {
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') return true;
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return url.pathname.startsWith('/am/share/');
  }
  return false;
}

function isAlightSharePage(url) {
  if (!isStandardPublicHttps(url)) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') {
    return ALIGHT_SHORT_PATH_RE.test(url.pathname) || (url.pathname === '/' && url.search.length > 1);
  }
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return ALIGHT_SHARE_PATH_RE.test(url.pathname);
  }
  return false;
}

function isAlightArchiveUrl(url) {
  return (
    isStandardPublicHttps(url) &&
    url.hostname.toLowerCase() === ALIGHT_STORAGE_HOST &&
    ALIGHT_ARCHIVE_PATH_RE.test(url.pathname) &&
    url.search === '?alt=media'
  );
}

function buildAlightPackageUrl(shareUrl) {
  if (!isAlightSharePage(shareUrl)) return null;
  const match = ALIGHT_SHARE_PATH_RE.exec(shareUrl.pathname);
  const objectPath = match?.[1];
  if (!objectPath) return null;
  return new URL(
    `https://${ALIGHT_STORAGE_HOST}${ALIGHT_STORAGE_ROOT}${objectPath.replace(/\//g, '%2F')}%2Fprojectfiles.zip?alt=media`,
  );
}

function parseTarget(raw) {
  if (!raw || raw.length > 8192) return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol === 'http:' && isAlightShareUrl(url)) {
    url.protocol = 'https:';
  }
  return isStandardPublicHttps(url) ? url : null;
}

async function fetchSafe(initialUrl, allowHop, timeoutMs = 15000) {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowHop(current)) {
      throw new Error('Disallowed redirect destination.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': PROXY_USER_AGENT,
        },
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { response, finalUrl: current };
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error('Too many redirects.');
}

async function fetchSocialWithCookies(initialUrl, timeoutMs = 12000) {
  let current = initialUrl;
  const cookies = new Map();
  const collectCookies = (resp) => {
    const list = typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [];
    const fallback = resp.headers.get('set-cookie');
    const rawList = list.length > 0 ? list : fallback ? [fallback] : [];
    for (const entry of rawList) {
      const pair = entry.split(';')[0]?.trim();
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) {
        cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  };
  const buildCookieHeader = () =>
    Array.from(cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedSocialUrl(current)) {
      throw new Error('Redirect target tidak diizinkan.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      const headers = {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
      };
      const ch = buildCookieHeader();
      if (ch) headers.Cookie = ch;
      response = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });
    } finally {
      clearTimeout(timer);
    }
    collectCookies(response);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { response, finalUrl: current, cookieHeader: buildCookieHeader() };
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current, cookieHeader: buildCookieHeader() };
  }
  throw new Error('Terlalu banyak redirect pada link sosial.');
}

function decodeHtmlEntities(input) {
  return input.replace(ENTITY_RE, (full, entity) => {
    const key = entity.toLowerCase();
    if (key === 'amp') return '&';
    if (key === 'quot') return '"';
    if (key === 'apos') return "'";
    if (key === 'lt') return '<';
    if (key === 'gt') return '>';
    if (key === 'nbsp') return ' ';
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function parsePreviewHtml(html, resolvedUrl) {
  const pkgUrl = buildAlightPackageUrl(resolvedUrl);
  if (!pkgUrl) return null;
  let title = '';
  let description = '';
  let thumbnailUrl = '';
  let amVersion;
  let maxFFVer;

  for (const tagMatch of html.matchAll(META_TAG_RE)) {
    const attrs = {};
    for (const attrMatch of tagMatch[0].matchAll(ATTR_RE)) {
      attrs[attrMatch[1].toLowerCase()] = decodeHtmlEntities(
        attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '',
      );
    }
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const content = attrs.content || '';
    if (!key || !content) continue;
    if (key === 'og:title' && !title) title = content.trim();
    if (key === 'og:description' && !description) description = content.trim();
    if (key === 'og:image' && !thumbnailUrl) thumbnailUrl = content.trim();
  }

  for (const cm of html.matchAll(AM_COMMENT_RE)) {
    if (cm[1] && !amVersion) amVersion = cm[1];
    if (cm[2] && maxFFVer === undefined) maxFFVer = Number.parseInt(cm[2], 10);
  }

  const out = {
    title: title || 'Alight Motion Project',
    description,
    resolvedUrl: resolvedUrl.toString(),
  };
  if (amVersion) out.amVersion = amVersion;
  if (typeof maxFFVer === 'number' && Number.isFinite(maxFFVer)) out.maxFFVer = maxFFVer;

  if (thumbnailUrl) {
    try {
      const imgUrl = new URL(thumbnailUrl);
      const expectedPrefix = pkgUrl.pathname.slice(0, pkgUrl.pathname.lastIndexOf('%2F'));
      const lastSep = imgUrl.pathname.lastIndexOf('%2F');
      if (
        isStandardPublicHttps(imgUrl) &&
        imgUrl.hostname.toLowerCase() === ALIGHT_STORAGE_HOST &&
        lastSep >= 0 &&
        imgUrl.pathname.slice(0, lastSep) === expectedPrefix &&
        ALIGHT_THUMB_NAME_RE.test(imgUrl.pathname.slice(lastSep + 3))
      ) {
        const qp = imgUrl.search.replace(/^\?/, '').split('&').filter(Boolean);
        if (qp.includes('alt=media') && qp.every((p) => p === 'alt=media' || ALIGHT_THUMB_TOKEN_RE.test(p))) {
          out.thumbnailUrl = imgUrl.toString();
        }
      }
    } catch {
      // Skip invalid thumbnail URL
    }
  }
  return out;
}

function normalizePresetUrlFromText(cleaned) {
  const parsed = parseTarget(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`);
  if (!parsed) return null;
  if (isAlightSharePage(parsed)) {
    return { url: parsed.toString(), kind: 'alight_share' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'drive.google.com') {
    const m = GDRIVE_FILE_PATH_RE.exec(parsed.pathname);
    if (m?.[1]) {
      return {
        url: `https://drive.google.com/uc?export=download&id=${m[1]}`,
        kind: 'gdrive_file',
      };
    }
    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[A-Za-z0-9_-]{10,}$/.test(idParam)) {
      return {
        url: `https://drive.google.com/uc?export=download&id=${idParam}`,
        kind: 'gdrive_file',
      };
    }
  }
  return null;
}

function extractPresetUrlsFromRawText(text) {
  if (!text) return [];
  const out = [];
  const seen = new Set();
  const matches = text.match(PRESET_URL_IN_TEXT_RE) ?? [];
  for (const raw of matches) {
    const cleaned = raw
      .replace(/^[\s(\[{<"'«]+/g, '')
      .replace(/[\s)\]}'"».,;:!?…]+$/g, '');
    const res = normalizePresetUrlFromText(cleaned);
    if (!res) continue;
    if (!seen.has(res.url)) {
      seen.add(res.url);
      out.push(res);
    }
  }
  return out;
}

async function verifyAlightCandidateServer(rawUrl) {
  const parsed = parseTarget(rawUrl);
  if (!parsed || !isAlightSharePage(parsed)) {
    return { ok: false, reason: 'Bukan share link Alight Motion yang valid.' };
  }
  try {
    const { response, finalUrl } = await fetchSafe(parsed, isAlightSharePage, 10000);
    if (!response.ok || !buildAlightPackageUrl(finalUrl)) {
      return { ok: false, reason: 'Link Alight Motion tidak dapat dijangkau atau sudah dihapus.' };
    }
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > MAX_SHARE_HTML_BYTES) {
      return { ok: false, reason: 'Halaman share melebihi batas ukuran.' };
    }
    const preview = parsePreviewHtml(new TextDecoder('utf-8').decode(buf), finalUrl);
    if (!preview) {
      return { ok: false, reason: 'Metadata proyek tidak ditemukan.' };
    }
    return { ok: true, resolvedUrl: finalUrl.toString(), preview };
  } catch (err) {
    return { ok: false, reason: err?.message || 'Gagal memeriksa link.' };
  }
}

async function handleResolveSocial(rawUrl, request, env) {
  const target = parseTarget(rawUrl);
  if (!target || !isAllowedSocialUrl(target)) {
    return jsonResponse(
      { error: 'URL harus berupa link video TikTok atau YouTube yang valid.' },
      400,
      request,
      env,
    );
  }

  const host = target.hostname.toLowerCase();
  const isTikTok = host.includes('tiktok.com');
  const sources = [];
  let authorHandle;
  let videoTitle;
  let commentsBlockedByPlatform = false;

  try {
    const { response, finalUrl, cookieHeader } = await fetchSocialWithCookies(target, 12000);
    const rawBuf = new Uint8Array(await response.arrayBuffer());
    const html =
      rawBuf.byteLength <= MAX_SOCIAL_HTML_BYTES ? new TextDecoder('utf-8').decode(rawBuf) : '';

    if (isTikTok && html) {
      const rehydrationMatch =
        /<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
      let creatorUid = '';
      if (rehydrationMatch?.[1]) {
        try {
          const json = JSON.parse(rehydrationMatch[1]);
          const item =
            json?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
          if (item?.desc) {
            videoTitle = item.desc;
            sources.push({ source: 'video_caption', trustScore: 75, text: item.desc });
          }
          if (item?.author?.uniqueId) {
            creatorUid = item.author.uniqueId.toLowerCase();
            authorHandle = `@${item.author.uniqueId}`;
          }
          if (item?.author?.signature) {
            sources.push({
              source: 'creator_bio',
              trustScore: 70,
              text: item.author.signature,
              authorHandle,
            });
          }
        } catch {
          // Ignore malformed rehydration payload
        }
      }

      if (!videoTitle) {
        try {
          const oeResp = await fetch(
            `https://www.tiktok.com/oembed?url=${encodeURIComponent(finalUrl.toString())}`,
            { headers: { 'User-Agent': BROWSER_UA } },
          );
          if (oeResp.ok) {
            const oe = await oeResp.json();
            if (oe.title) {
              videoTitle = oe.title;
              sources.push({ source: 'video_caption', trustScore: 75, text: oe.title });
            }
            if (oe.author_unique_id && !authorHandle) {
              authorHandle = `@${oe.author_unique_id}`;
              creatorUid = oe.author_unique_id.toLowerCase();
            }
          }
        } catch {
          // Ignore oEmbed failure
        }
      }

      const vidMatch = /\/(?:video|photo)\/(\d+)/.exec(finalUrl.pathname);
      if (vidMatch?.[1]) {
        try {
          const cHeaders = {
            'User-Agent': BROWSER_UA,
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
            Referer: finalUrl.toString(),
          };
          if (cookieHeader) cHeaders.Cookie = cookieHeader;
          const cResp = await fetch(
            `https://www.tiktok.com/api/comment/list/?aid=1988&aweme_id=${vidMatch[1]}&count=30&cursor=0`,
            { headers: cHeaders },
          );
          const cText = await cResp.text();
          let cJson = null;
          if (cText.trim().startsWith('{')) {
            try {
              cJson = JSON.parse(cText);
            } catch {
              cJson = null;
            }
          }
          if (cJson && Array.isArray(cJson.comments) && cJson.comments.length > 0) {
            const replyCandidates = [];
            for (const cm of cJson.comments) {
              const txt = typeof cm.text === 'string' ? cm.text : '';
              if (!txt) continue;
              const u = (cm.user?.unique_id ?? '').toLowerCase();
              const isCreator = Boolean(creatorUid && u && u === creatorUid);
              if (isCreator && cm.stick_position === 1) {
                sources.push({ source: 'creator_pinned_comment', trustScore: 95, text: txt, authorHandle: `@${u}` });
              } else if (isCreator) {
                sources.push({ source: 'creator_comment', trustScore: 90, text: txt, authorHandle: `@${u}` });
              } else if (cm.is_author_digged) {
                sources.push({ source: 'creator_liked_comment', trustScore: 35, text: txt, authorHandle: u ? `@${u}` : undefined });
              } else {
                sources.push({ source: 'viewer_comment', trustScore: 10, text: txt, authorHandle: u ? `@${u}` : undefined });
              }
              if (cm.cid && Number(cm.reply_comment_total || 0) > 0 && (isCreator || /preset|link|5mb|xml|mana|bagi/i.test(txt))) {
                replyCandidates.push({ cid: String(cm.cid), isCreator });
              }
            }
            // Fallback: inspect up to 4 comment reply threads when top-level comments have no preset link
            const hasTopLevelPreset = sources.some((s) => extractPresetUrlsFromRawText(s.text).length > 0);
            if (!hasTopLevelPreset && replyCandidates.length > 0) {
              replyCandidates.sort((a, b) => Number(b.isCreator) - Number(a.isCreator));
              for (const rc of replyCandidates.slice(0, 4)) {
                try {
                  const rResp = await fetch(
                    `https://www.tiktok.com/api/comment/list/reply/?aid=1988&item_id=${vidMatch[1]}&comment_id=${encodeURIComponent(rc.cid)}&count=20&cursor=0`,
                    { headers: cHeaders },
                  );
                  const rText = await rResp.text();
                  if (!rText.trim().startsWith('{')) continue;
                  const rJson = JSON.parse(rText);
                  for (const rm of Array.isArray(rJson?.comments) ? rJson.comments : []) {
                    const rt = typeof rm.text === 'string' ? rm.text : '';
                    if (!rt) continue;
                    const ru = (rm.user?.unique_id ?? '').toLowerCase();
                    const rIsCreator = Boolean(creatorUid && ru && ru === creatorUid);
                    sources.push({
                      source: rIsCreator ? 'creator_comment' : 'viewer_comment',
                      trustScore: rIsCreator ? 88 : 12,
                      text: rt,
                      authorHandle: ru ? `@${ru}` : undefined,
                    });
                  }
                  if (sources.some((s) => extractPresetUrlsFromRawText(s.text).length > 0)) break;
                } catch {
                  // Ignore single reply thread error
                }
              }
            }
          } else {
            commentsBlockedByPlatform = true;
          }
        } catch {
          commentsBlockedByPlatform = true;
        }
      }
    } else if (!isTikTok && html) {
      const titleMatch = /"title":"((?:[^"\\]|\\.)*)"/.exec(html);
      if (titleMatch?.[1]) {
        try {
          videoTitle = JSON.parse(`"${titleMatch[1]}"`);
        } catch {
          // ignore
        }
      }
      const descMatch = /"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(html);
      if (descMatch?.[1]) {
        try {
          const desc = JSON.parse(`"${descMatch[1]}"`);
          sources.push({ source: 'video_caption', trustScore: 75, text: desc });
        } catch {
          // ignore
        }
      }
    }

    sources.sort((a, b) => b.trustScore - a.trustScore);
    const orderedCandidates = [];
    const seenUrls = new Set();
    for (const s of sources) {
      for (const found of extractPresetUrlsFromRawText(s.text)) {
        if (!seenUrls.has(found.url)) {
          seenUrls.add(found.url);
          orderedCandidates.push({
            url: found.url,
            kind: found.kind,
            source: s.source,
            trustScore: s.trustScore,
            authorHandle: s.authorHandle,
          });
        }
      }
    }

    const audit = [];
    let winner = null;
    for (const cand of orderedCandidates.slice(0, 6)) {
      if (cand.kind === 'gdrive_file') {
        if (!winner) {
          winner = {
            url: cand.url,
            kind: 'gdrive_file',
            resolvedUrl: cand.url,
            source: cand.source,
            trustScore: cand.trustScore,
            preview: null,
          };
        }
        audit.push({ url: cand.url, kind: cand.kind, source: cand.source, status: 'verified', resolvedUrl: cand.url });
        continue;
      }
      if (winner) {
        audit.push({ url: cand.url, kind: cand.kind, source: cand.source, status: 'skipped' });
        continue;
      }
      const check = await verifyAlightCandidateServer(cand.url);
      if (check.ok && check.resolvedUrl) {
        winner = {
          url: cand.url,
          kind: 'alight_share',
          resolvedUrl: check.resolvedUrl,
          source: cand.source,
          trustScore: cand.trustScore,
          preview: check.preview ?? null,
        };
        audit.push({ url: cand.url, kind: cand.kind, source: cand.source, status: 'verified', resolvedUrl: check.resolvedUrl });
      } else {
        audit.push({ url: cand.url, kind: cand.kind, source: cand.source, status: 'failed', reason: check.reason });
      }
    }

    return jsonResponse(
      {
        platform: isTikTok ? 'tiktok' : 'youtube',
        finalUrl: finalUrl.toString(),
        authorHandle,
        videoTitle,
        commentsBlockedByPlatform,
        candidates: orderedCandidates,
        winner,
        audit,
      },
      200,
      request,
      env,
    );
  } catch (err) {
    return jsonResponse(
      { error: err?.message || 'Gagal membaca halaman video sosial.' },
      502,
      request,
      env,
    );
  }
}

async function handleMediaRequest(key, request, env, ctx) {
  if (!MEDIA_KEY_RE.test(key)) {
    return jsonResponse({ error: 'Invalid media key.' }, 400, request, env);
  }
  const contentType = guessMediaContentType(key);
  const baseHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, ETag',
  };

  // Prefer R2 bucket when bound (future 10 GB $0 egress scale path)
  if (env?.MEDIA_BUCKET) {
    const rangeHeader = request.headers.get('Range');
    const obj = await env.MEDIA_BUCKET.get(key, rangeHeader ? { range: request.headers } : undefined);
    if (!obj) return jsonResponse({ error: 'Media not found.' }, 404, request, env);
    const headers = new Headers(baseHeaders);
    headers.set('ETag', obj.httpEtag || `"${key}"`);
    if (request.method === 'HEAD') {
      headers.set('Content-Length', String(obj.size));
      return new Response(null, { status: 200, headers });
    }
    if (rangeHeader && obj.range && 'offset' in obj.range && 'length' in obj.range) {
      const start = obj.range.offset;
      const end = start + obj.range.length - 1;
      headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
      headers.set('Content-Length', String(obj.range.length));
      return new Response(obj.body, { status: 206, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { status: 200, headers });
  }

  if (!env?.MEDIA_KV) {
    return jsonResponse({ error: 'Media storage is not bound.' }, 503, request, env);
  }

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const reqUrlObj = new URL(request.url);
  const ver = reqUrlObj.searchParams.get('v');
  const cacheReq = new Request(
    `${reqUrlObj.origin}/media/${key}${ver ? `?v=${encodeURIComponent(ver)}` : ''}`,
    { method: 'GET' },
  );
  let fullBuf = null;
  if (cache) {
    const cached = await cache.match(cacheReq);
    if (cached) {
      fullBuf = await cached.arrayBuffer();
    }
  }
  if (!fullBuf) {
    fullBuf = await env.MEDIA_KV.get(key, 'arrayBuffer');
    if (!fullBuf) return jsonResponse({ error: 'Media not found.' }, 404, request, env);
    if (cache && ctx && fullBuf.byteLength <= 10 * 1024 * 1024) {
      ctx.waitUntil(
        cache.put(
          cacheReq,
          new Response(fullBuf.slice(0), {
            status: 200,
            headers: { ...baseHeaders, 'Content-Length': String(fullBuf.byteLength) },
          }),
        ),
      );
    }
  }

  const totalSize = fullBuf.byteLength;
  const headers = new Headers(baseHeaders);
  headers.set('ETag', `"kv-${totalSize}"`);

  if (request.method === 'HEAD') {
    headers.set('Content-Length', String(totalSize));
    return new Response(null, { status: 200, headers });
  }

  const parsedRange = parseByteRange(request.headers.get('Range'), totalSize);
  if (parsedRange?.invalid) {
    headers.set('Content-Range', `bytes */${totalSize}`);
    return new Response(null, { status: 416, headers });
  }
  if (parsedRange) {
    const slice = fullBuf.slice(parsedRange.start, parsedRange.end + 1);
    headers.set('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${totalSize}`);
    headers.set('Content-Length', String(slice.byteLength));
    return new Response(slice, { status: 206, headers });
  }

  headers.set('Content-Length', String(totalSize));
  return new Response(fullBuf, { status: 200, headers });
}

async function handleCatalogRequest(reqUrl, request, env, ctx) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Catalog database is not bound.' }, 503, request, env);
  }
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  const page = Math.max(1, Number.parseInt(reqUrl.searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(60, Math.max(1, Number.parseInt(reqUrl.searchParams.get('limit') || '24', 10) || 24));
  const offset = (page - 1) * limit;
  const ratio = (reqUrl.searchParams.get('ratio') || 'all').trim();
  const photos = (reqUrl.searchParams.get('photos') || 'all').trim();
  const q = (reqUrl.searchParams.get('q') || '').trim().toLowerCase();

  const where = ['status = ?', 'has_audio = 1'];
  const binds = ['published'];
  if (ratio === '9:16' || ratio === '1:1') {
    where.push('aspect_ratio = ?');
    binds.push(ratio);
  }
  if (photos === '1') {
    where.push('photo_slot_count = 1');
  } else if (photos === '2-3') {
    where.push('photo_slot_count BETWEEN 2 AND 3');
  } else if (photos === '4+') {
    where.push('photo_slot_count >= 4');
  }
  if (q) {
    where.push('(LOWER(title) LIKE ? OR LOWER(creator_handle) LIKE ?)');
    binds.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = where.join(' AND ');
  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM presets WHERE ${whereSql}`)
    .bind(...binds)
    .first();
  const total = Number(countRow?.cnt || 0);

  const rowsRes = await env.DB.prepare(
    `SELECT * FROM presets WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  )
    .bind(...binds, limit, offset)
    .all();

  const workerOrigin = reqUrl.origin;
  const items = (rowsRes?.results || []).map((row) => mapCatalogRow(row, workerOrigin));
  const resp = new Response(
    JSON.stringify({ items, page, limit, total, hasMore: offset + items.length < total }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=10, s-maxage=20',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
  if (cache && ctx) {
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  }
  return resp;
}

export default {
  async fetch(request, env, ctx) {
    const reqUrl = new URL(request.url);
    const path = reqUrl.pathname;

    if (request.method === 'OPTIONS') {
      if (!isOriginAllowed(request, env, false)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    // Public health check
    if (path === '/health' && (request.method === 'GET' || request.method === 'HEAD')) {
      return jsonResponse({ ok: true, service: 'preset-studio-api', hasDb: Boolean(env?.DB), hasMedia: Boolean(env?.MEDIA_BUCKET || env?.MEDIA_KV) }, 200, request, env);
    }

    // Public CDN-cached media delivery (supports <img>, <video>, and HTTP 206 byte ranges)
    if (path.startsWith('/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
      return await handleMediaRequest(decodeURIComponent(path.slice('/media/'.length)), request, env, ctx);
    }

    // Public paginated catalog API
    if (path === '/api/catalog' && request.method === 'GET') {
      return await handleCatalogRequest(reqUrl, request, env, ctx);
    }

    // Public like toggle API (origin-restricted, privacy-preserving hashed voter id)
    if (request.method === 'POST' && /^\/api\/presets\/[a-z0-9_-]+\/like$/i.test(path)) {
      if (!isOriginAllowed(request, env, true)) {
        return new Response(JSON.stringify({ error: 'Origin not allowed.' }), {
          status: 403,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            Vary: 'Origin',
          },
        });
      }
      const rl = checkRateLimit(request, 'like', 60);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again shortly.' }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Retry-After': String(rl.retryAfterSec),
            ...corsHeaders(request, env),
          },
        });
      }
      if (!env?.DB) return jsonResponse({ error: 'Database not bound.' }, 503, request, env);
      const slugMatch = /^\/api\/presets\/([a-z0-9_-]+)\/like$/i.exec(path);
      const slug = (slugMatch?.[1] || '').toLowerCase();
      if (!slug) return jsonResponse({ error: 'Invalid slug.' }, 400, request, env);

      const exists = await env.DB.prepare('SELECT slug FROM presets WHERE slug = ? AND status = ?')
        .bind(slug, 'published')
        .first();
      if (!exists) return jsonResponse({ error: 'Preset not found.' }, 404, request, env);

      let body = {};
      try {
        const text = await request.text();
        if (text.trim()) body = JSON.parse(text);
      } catch {
        return jsonResponse({ error: 'Invalid JSON body.' }, 400, request, env);
      }

      const voterHash = await computeVoterHash(request);
      let nextLiked;
      if (typeof body.liked === 'boolean') {
        nextLiked = body.liked;
      } else {
        const prev = await env.DB.prepare(
          'SELECT 1 AS ok FROM preset_likes WHERE preset_slug = ? AND voter_hash = ?',
        )
          .bind(slug, voterHash)
          .first();
        nextLiked = !prev;
      }

      if (nextLiked) {
        await env.DB.prepare(
          'INSERT OR IGNORE INTO preset_likes (preset_slug, voter_hash, created_at) VALUES (?, ?, ?)',
        )
          .bind(slug, voterHash, Date.now())
          .run();
      } else {
        await env.DB.prepare(
          'DELETE FROM preset_likes WHERE preset_slug = ? AND voter_hash = ?',
        )
          .bind(slug, voterHash)
          .run();
      }

      await env.DB.prepare(
        'UPDATE presets SET like_count = (SELECT COUNT(*) FROM preset_likes WHERE preset_slug = ?) WHERE slug = ?',
      )
        .bind(slug, slug)
        .run();

      const updated = await env.DB.prepare('SELECT like_count FROM presets WHERE slug = ?')
        .bind(slug)
        .first();
      const likeCount = Number(updated?.like_count || 0);

      const cache = typeof caches !== 'undefined' ? caches.default : null;
      if (cache && ctx) {
        const defaultCatalogUrl = `${reqUrl.origin}/api/catalog?page=1&limit=24`;
        ctx.waitUntil(cache.delete(new Request(defaultCatalogUrl, { method: 'GET' })));
      }

      return jsonResponse({ ok: true, slug, liked: nextLiked, likeCount }, 200, request, env);
    }

    // Public single preset detail API
    if (path.startsWith('/api/presets/') && request.method === 'GET') {
      if (!env?.DB) return jsonResponse({ error: 'Database not bound.' }, 503, request, env);
      const slug = path.slice('/api/presets/'.length).replace(/[^a-z0-9_-]/gi, '');
      if (!slug) return jsonResponse({ error: 'Invalid slug.' }, 400, request, env);
      const row = await env.DB.prepare('SELECT * FROM presets WHERE slug = ? AND status = ?')
        .bind(slug, 'published')
        .first();
      if (!row) return jsonResponse({ error: 'Preset not found.' }, 404, request, env);
      return jsonResponse(mapCatalogRow(row, reqUrl.origin), 200, request, env);
    }

    // Secret-protected Admin API (publish / instant takedown)
    if (path.startsWith('/api/admin/presets')) {
      const auth = isAdminAuthorized(request, env);
      if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status, request, env);
      if (!env?.DB) return jsonResponse({ error: 'Database not bound.' }, 503, request, env);

      if (request.method === 'POST' && path === '/api/admin/presets') {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ error: 'Invalid JSON body.' }, 400, request, env);
        }
        const slug = String(body.slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!slug || !body.title || !body.sourceAmUrl) {
          return jsonResponse({ error: 'slug, title, and sourceAmUrl are required.' }, 400, request, env);
        }
        const now = Date.now();
        await env.DB.prepare(
          `INSERT OR REPLACE INTO presets (
            id, slug, title, creator_handle, tiktok_url, source_am_url, source_name,
            aspect_ratio, photo_slot_count, duration_ms, scene_count, has_audio,
            cover_key, preview_key, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(
            `catalog::${slug}`,
            slug,
            String(body.title).slice(0, 120),
            String(body.creatorHandle || '').slice(0, 64),
            body.tiktokUrl ? String(body.tiktokUrl).slice(0, 512) : null,
            String(body.sourceAmUrl).slice(0, 512),
            String(body.sourceName || `${slug}.amproj`).slice(0, 120),
            body.aspectLabel === '1:1' ? '1:1' : '9:16',
            Math.max(0, Number(body.photoSlotCount || 0)),
            Math.max(0, Number(body.durationMs || 0)),
            Math.max(1, Number(body.sceneCount || 1)),
            body.hasAudio === false ? 0 : 1,
            `presets/${slug}/cover.webp`,
            `presets/${slug}/preview.mp4`,
            body.status === 'draft' ? 'draft' : 'published',
            Number(body.createdAt || now),
            now,
          )
          .run();
        return jsonResponse({ ok: true, slug }, 200, request, env);
      }

      if (request.method === 'DELETE' && path.startsWith('/api/admin/presets/')) {
        const slug = path.slice('/api/admin/presets/'.length).replace(/[^a-z0-9_-]/gi, '');
        if (!slug) return jsonResponse({ error: 'Invalid slug.' }, 400, request, env);
        await env.DB.prepare('UPDATE presets SET status = ?, updated_at = ? WHERE slug = ?')
          .bind('removed', Date.now(), slug)
          .run();
        return jsonResponse({ ok: true, slug, status: 'removed' }, 200, request, env);
      }
      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env);
    }

    // Strict Origin enforcement on all proxy endpoints (closes open-proxy bypass!)
    if (!isOriginAllowed(request, env, true)) {
      return new Response(JSON.stringify({ error: 'Origin not allowed.' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
        },
      });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env);
    }

    const rawUrl = reqUrl.searchParams.get('url');
    if (path === '/api/resolve-social') {
      const rl = checkRateLimit(request, 'resolve', 30);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again shortly.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(rl.retryAfterSec), ...corsHeaders(request, env) },
        });
      }
      const cache = typeof caches !== 'undefined' ? caches.default : null;
      const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
      if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const clone = new Response(hit.body, hit);
          const ch = corsHeaders(request, env);
          for (const [k, v] of Object.entries(ch)) clone.headers.set(k, v);
          return clone;
        }
      }
      const res = await handleResolveSocial(rawUrl, request, env);
      if (cache && ctx && res.status === 200) {
        const cacheCopy = res.clone();
        cacheCopy.headers.set('Cache-Control', 'public, max-age=900');
        ctx.waitUntil(cache.put(cacheKey, cacheCopy));
      }
      return res;
    }

    const target = parseTarget(rawUrl);
    if (!target) {
      return jsonResponse({ error: 'Invalid or disallowed URL.' }, 400, request, env);
    }

    if (path === '/api/link-preview') {
      if (!isAlightSharePage(target)) {
        return jsonResponse({ error: 'Invalid Alight Motion share link.' }, 400, request, env);
      }
      const cache = typeof caches !== 'undefined' ? caches.default : null;
      const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
      if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const clone = new Response(hit.body, hit);
          const ch = corsHeaders(request, env);
          for (const [k, v] of Object.entries(ch)) clone.headers.set(k, v);
          return clone;
        }
      }
      try {
        const { response, finalUrl } = await fetchSafe(target, isAlightSharePage);
        if (!response.ok || !buildAlightPackageUrl(finalUrl)) {
          return jsonResponse({ error: 'Share link unavailable.' }, 404, request, env);
        }
        const buf = new Uint8Array(await response.arrayBuffer());
        if (buf.byteLength > MAX_SHARE_HTML_BYTES) {
          return jsonResponse({ error: 'Share page too large.' }, 413, request, env);
        }
        const preview = parsePreviewHtml(new TextDecoder('utf-8').decode(buf), finalUrl);
        if (!preview) {
          return jsonResponse({ error: 'Preview metadata not found.' }, 404, request, env);
        }
        const res = jsonResponse(preview, 200, request, env);
        if (cache && ctx) {
          const cacheCopy = res.clone();
          cacheCopy.headers.set('Cache-Control', 'public, max-age=600');
          ctx.waitUntil(cache.put(cacheKey, cacheCopy));
        }
        return res;
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Preview lookup failed.' }, 502, request, env);
      }
    }

    if (path === '/api/link-download') {
      const rl = checkRateLimit(request, 'download', 20);
      if (!rl.allowed) {
        return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again shortly.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': String(rl.retryAfterSec), ...corsHeaders(request, env) },
        });
      }
      const alight = isAlightShareUrl(target);
      try {
        let downloadTarget = target;
        let resolvedLabelUrl = target.toString();

        if (alight) {
          if (!isAlightSharePage(target)) {
            return jsonResponse(
              { code: 'ALIGHT_UNAVAILABLE', error: 'Unrecognized Alight Motion link.' },
              400,
              request,
              env,
            );
          }
          let canonical = target;
          if (!buildAlightPackageUrl(canonical)) {
            const resolved = await fetchSafe(target, isAlightSharePage);
            if (!resolved.response.ok || !buildAlightPackageUrl(resolved.finalUrl)) {
              return jsonResponse(
                { code: 'ALIGHT_UNAVAILABLE', error: 'Could not resolve Alight Motion link.' },
                404,
                request,
                env,
              );
            }
            canonical = resolved.finalUrl;
          }
          const pkgUrl = buildAlightPackageUrl(canonical);
          if (!pkgUrl) {
            return jsonResponse(
              { code: 'ALIGHT_UNAVAILABLE', error: 'Package URL unavailable.' },
              404,
              request,
              env,
            );
          }
          downloadTarget = pkgUrl;
          resolvedLabelUrl = canonical.toString();
        } else if (!isAllowedDownloadHost(target, env)) {
          return jsonResponse(
            {
              code: 'HOST_NOT_ALLOWED',
              error:
                'Download host is not in the proxy allowlist. Supported hosts: Alight Motion, Google Drive, GitHub, Dropbox, MediaFire.',
            },
            403,
            request,
            env,
          );
        }

        const allowHop = alight ? isAlightArchiveUrl : (u) => isAllowedDownloadHost(u, env);
        const { response, finalUrl } = await fetchSafe(downloadTarget, allowHop);
        if (!response.ok) {
          return jsonResponse(
            {
              code: alight && response.status >= 400 && response.status < 500 ? 'ALIGHT_UNAVAILABLE' : 'NETWORK',
              error: alight
                ? 'This Alight Motion package is unavailable or private.'
                : `Upstream returned HTTP ${response.status}.`,
            },
            response.status,
            request,
            env,
          );
        }

        const ct = response.headers.get('content-type') || 'application/octet-stream';
        if (ct.toLowerCase().includes('text/html') || ct.toLowerCase().includes('application/xhtml+xml')) {
          return jsonResponse(
            {
              code: 'HTML_PAGE',
              error: 'The URL returned a web page instead of an XML or .amproj/.zip file.',
            },
            415,
            request,
            env,
          );
        }

        const cl = Number.parseInt(response.headers.get('content-length') || '-1', 10);
        if (Number.isFinite(cl) && cl > MAX_DOWNLOAD_BYTES) {
          return jsonResponse(
            { code: 'TOO_LARGE', error: 'Archive exceeds 256 MB size limit.' },
            413,
            request,
            env,
          );
        }

        const headers = new Headers({
          'Content-Type': ct,
          'Cache-Control': 'no-store',
          'X-Resolved-Url': alight ? resolvedLabelUrl : finalUrl.toString(),
          ...corsHeaders(request, env),
        });
        if (Number.isFinite(cl) && cl > 0) headers.set('Content-Length', String(cl));
        const disp = response.headers.get('content-disposition');
        if (disp) headers.set('Content-Disposition', disp);

        return new Response(response.body, { status: 200, headers });
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Download proxy error.' }, 502, request, env);
      }
    }

    return jsonResponse({ error: 'Not found.' }, 404, request, env);
  },
};
