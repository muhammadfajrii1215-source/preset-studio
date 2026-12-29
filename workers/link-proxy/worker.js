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

function isOriginAllowed(request, env) {
  const allowedList = getAllowedOrigins(env);
  if (!allowedList) return true;
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  if (!origin) return true;
  return allowedList.includes(origin);
}

function corsHeaders(request, env) {
  const allowedList = getAllowedOrigins(env);
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  const headers = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Disposition, X-Resolved-Url',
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

export default {
  async fetch(request, env) {
    if (!isOriginAllowed(request, env)) {
      return new Response(JSON.stringify({ error: 'Origin not allowed.' }), {
        status: 403,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          Vary: 'Origin',
        },
      });
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env);
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'preset-studio-link-proxy' }, 200, request, env);
    }

    const rawUrl = reqUrl.searchParams.get('url');
    if (reqUrl.pathname === '/api/resolve-social') {
      return await handleResolveSocial(rawUrl, request, env);
    }

    const target = parseTarget(rawUrl);
    if (!target) {
      return jsonResponse({ error: 'Invalid or disallowed URL.' }, 400, request, env);
    }

    if (reqUrl.pathname === '/api/link-preview') {
      if (!isAlightSharePage(target)) {
        return jsonResponse({ error: 'Invalid Alight Motion share link.' }, 400, request, env);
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
        return jsonResponse(preview, 200, request, env);
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Preview lookup failed.' }, 502, request, env);
      }
    }

    if (reqUrl.pathname === '/api/link-download') {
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
