import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

interface NodeReadStreamLike {
  pipe(destination: unknown): void;
  on(event: 'error', listener: (err: unknown) => void): void;
}

interface NodeFsLike {
  existsSync(path: URL): boolean;
  createReadStream(path: URL): NodeReadStreamLike;
}

interface DevReqLike {
  method?: string;
  url?: string;
}

interface DevResLike {
  statusCode: number;
  headersSent?: boolean;
  setHeader(name: string, value: string): void;
  write(chunk: Uint8Array | string): boolean;
  end(body?: string | Uint8Array): void;
}

const CATALOG_FILE_URL = new URL('./public/effects-catalog.json', import.meta.url);
const SAMPLE_FILE_URL = new URL('../../samples/prstdap-1182.xml', import.meta.url);
const SAMPLE_DISPLAY_NAME = 'prstdap-1182.xml';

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
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const MAX_REDIRECTS = 6;

let fsModulePromise: Promise<NodeFsLike> | null = null;

function loadNodeFs(): Promise<NodeFsLike> {
  if (!fsModulePromise) {
    const specifier: string = 'node:fs';
    fsModulePromise = import(/* @vite-ignore */ specifier) as Promise<NodeFsLike>;
  }
  return fsModulePromise;
}

function sendJson(res: DevResLike, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function streamLocalFile(fs: NodeFsLike, fileUrl: URL, contentType: string, res: DevResLike): void {
  if (!fs.existsSync(fileUrl)) {
    sendJson(res, 404, { error: 'Local asset not found' });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');

  const stream = fs.createReadStream(fileUrl);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ error: 'Failed to read local asset' }));
  });
  stream.pipe(res);
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

function isStandardPublicHttps(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    (url.port === '' || url.port === '443') &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !isPrivateOrLocalHostname(url.hostname)
  );
}

function isAlightShareUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') return true;
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return url.pathname.startsWith('/am/share/');
  }
  return false;
}

function isAlightSharePage(url: URL): boolean {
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

function isAlightArchiveUrl(url: URL): boolean {
  return (
    isStandardPublicHttps(url) &&
    url.hostname.toLowerCase() === ALIGHT_STORAGE_HOST &&
    ALIGHT_ARCHIVE_PATH_RE.test(url.pathname) &&
    url.search === '?alt=media'
  );
}

function buildAlightPackageUrl(shareUrl: URL): URL | null {
  if (!isAlightSharePage(shareUrl)) return null;
  const match = ALIGHT_SHARE_PATH_RE.exec(shareUrl.pathname);
  const objectPath = match?.[1];
  if (!objectPath) return null;
  return new URL(
    `https://${ALIGHT_STORAGE_HOST}${ALIGHT_STORAGE_ROOT}${objectPath.replace(/\//g, '%2F')}%2Fprojectfiles.zip?alt=media`,
  );
}

function parseRequestedTargetUrl(raw: string | null): URL | null {
  if (!raw || raw.length > 8192) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol === 'http:' && isAlightShareUrl(url)) {
    url.protocol = 'https:';
  }
  if (!isStandardPublicHttps(url)) return null;
  return url;
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  allowHop: (candidate: URL) => boolean,
  timeoutMs: number,
): Promise<{ response: Response; finalUrl: URL }> {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowHop(current)) {
      throw new Error('Blocked disallowed redirect target.');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'PresetStudio/1.0',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return { response, finalUrl: current };
      }
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error('Too many redirects while resolving link.');
}

function decodeHtmlEntities(input: string): string {
  return input.replace(ENTITY_RE, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'nbsp') return ' ';
    const cp = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);
    if (Number.isFinite(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
      return String.fromCodePoint(cp);
    }
    return full;
  });
}

function parseAlightHtmlPreview(html: string, resolvedUrl: URL) {
  const fields: Record<string, string> = {};
  let tagMatch: RegExpExecArray | null;
  META_TAG_RE.lastIndex = 0;
  while ((tagMatch = META_TAG_RE.exec(html)) !== null) {
    const attrs: Record<string, string> = {};
    let attrMatch: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;
    while ((attrMatch = ATTR_RE.exec(tagMatch[0])) !== null) {
      const k = (attrMatch[1] ?? '').toLowerCase();
      const v = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (k) attrs[k] = v;
    }
    const prop = (attrs.property || attrs.name || '').toLowerCase();
    if (prop && attrs.content !== undefined && attrs.content.length <= 2048) {
      fields[prop] = decodeHtmlEntities(attrs.content).trim();
    }
  }

  const title = (fields['og:title'] ?? '').slice(0, 160).trim();
  if (!title) return null;
  const description = (fields['og:description'] ?? '').slice(0, 400).trim() || undefined;

  let thumbnailUrl: string | undefined;
  const pkgUrl = buildAlightPackageUrl(resolvedUrl);
  if (fields['og:image'] && pkgUrl) {
    try {
      const imgUrl = new URL(fields['og:image']);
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
          thumbnailUrl = imgUrl.toString();
        }
      }
    } catch {
      // ignore invalid og:image
    }
  }

  let amVersion: string | undefined;
  let maxFFVer: number | undefined;
  let commentMatch: RegExpExecArray | null;
  AM_COMMENT_RE.lastIndex = 0;
  while ((commentMatch = AM_COMMENT_RE.exec(html)) !== null) {
    if (commentMatch[1]) amVersion = commentMatch[1];
    if (commentMatch[2]) {
      const n = Number.parseInt(commentMatch[2], 10);
      if (Number.isFinite(n)) maxFFVer = n;
    }
  }

  return {
    title,
    description,
    thumbnailUrl,
    resolvedUrl: resolvedUrl.toString(),
    amVersion,
    maxFFVer,
  };
}

async function readTextCapped(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength <= maxBytes ? new TextDecoder('utf-8').decode(buf) : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

async function handleLinkPreviewRequest(rawUrl: string | null, res: DevResLike): Promise<void> {
  const target = parseRequestedTargetUrl(rawUrl);
  if (!target || !isAlightSharePage(target)) {
    sendJson(res, 400, { error: 'Invalid Alight Motion share link.' });
    return;
  }

  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(target, isAlightSharePage, 8_000);
    if (!response.ok || !buildAlightPackageUrl(finalUrl)) {
      sendJson(res, 404, { error: 'Alight Motion share link unavailable.' });
      return;
    }
    const html = await readTextCapped(response, MAX_SHARE_HTML_BYTES);
    if (!html) {
      sendJson(res, 413, { error: 'Share page exceeded preview size cap.' });
      return;
    }
    const preview = parseAlightHtmlPreview(html, finalUrl);
    if (!preview) {
      sendJson(res, 404, { error: 'Preview metadata not found on share page.' });
      return;
    }
    sendJson(res, 200, preview);
  } catch (err) {
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Failed to fetch link preview.',
    });
  }
}

async function handleLinkDownloadRequest(rawUrl: string | null, res: DevResLike): Promise<void> {
  const target = parseRequestedTargetUrl(rawUrl);
  if (!target) {
    sendJson(res, 400, { error: 'Invalid or disallowed project URL.' });
    return;
  }

  const alight = isAlightShareUrl(target);
  try {
    let downloadTarget = target;
    let resolvedLabelUrl = target.toString();

    if (alight) {
      if (!isAlightSharePage(target)) {
        sendJson(res, 400, { code: 'ALIGHT_UNAVAILABLE', error: 'Unrecognized Alight Motion link format.' });
        return;
      }
      let canonicalShare = target;
      if (!buildAlightPackageUrl(canonicalShare)) {
        const resolved = await fetchWithSafeRedirects(target, isAlightSharePage, 10_000);
        if (!resolved.response.ok || !buildAlightPackageUrl(resolved.finalUrl)) {
          sendJson(res, 404, {
            code: 'ALIGHT_UNAVAILABLE',
            error: 'Could not resolve this Alight Motion share link.',
          });
          return;
        }
        canonicalShare = resolved.finalUrl;
      }
      const pkgUrl = buildAlightPackageUrl(canonicalShare);
      if (!pkgUrl) {
        sendJson(res, 404, {
          code: 'ALIGHT_UNAVAILABLE',
          error: 'This Alight Motion link does not point to a project package.',
        });
        return;
      }
      downloadTarget = pkgUrl;
      resolvedLabelUrl = canonicalShare.toString();
    }

    const allowHop = alight ? isAlightArchiveUrl : isStandardPublicHttps;
    const { response, finalUrl } = await fetchWithSafeRedirects(downloadTarget, allowHop, 25_000);
    if (!response.ok) {
      if (alight && response.status >= 400 && response.status < 500) {
        sendJson(res, response.status, {
          code: 'ALIGHT_UNAVAILABLE',
          error: 'This Alight Motion package is unavailable or private.',
        });
        return;
      }
      sendJson(res, response.status, {
        error: `Upstream server returned HTTP ${response.status}.`,
      });
      return;
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const lowerCt = contentType.toLowerCase();
    if (lowerCt.includes('text/html') || lowerCt.includes('application/xhtml+xml')) {
      sendJson(res, 415, {
        code: 'HTML_PAGE',
        error: 'The URL returned an HTML web page instead of an XML or .amproj/.zip file.',
      });
      return;
    }

    const contentLengthHeader = response.headers.get('content-length');
    const declaredLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : -1;
    if (Number.isFinite(declaredLength) && declaredLength > MAX_DOWNLOAD_BYTES) {
      sendJson(res, 413, {
        code: 'TOO_LARGE',
        error: 'Project archive exceeds the 256 MB size limit.',
      });
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Resolved-Url', alight ? resolvedLabelUrl : finalUrl.toString());
    if (Number.isFinite(declaredLength) && declaredLength > 0) {
      res.setHeader('Content-Length', String(declaredLength));
    }
    const contentDisp = response.headers.get('content-disposition');
    if (contentDisp) {
      res.setHeader('Content-Disposition', contentDisp);
    }

    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer());
      res.end(buf);
      return;
    }

    const reader = response.body.getReader();
    let streamed = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      streamed += value.byteLength;
      if (streamed > MAX_DOWNLOAD_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
      res.write(value);
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : 'Failed to download project from link.',
      });
    } else {
      res.end();
    }
  }
}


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
const MAX_SOCIAL_HTML_BYTES = 2 * 1024 * 1024; // 2 MiB cap for social page HTML
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PRESET_URL_IN_TEXT_RE =
  /(?:https?:\/\/[^\s"'<>\\]+|(?:www\.)?(?:alightcreative\.com\/am\/share\/[^\s"'<>\\]+|alight\.link\/[^\s"'<>\\]+|alight\.page\.link\/[^\s"'<>\\]+|drive\.google\.com\/file\/d\/[^\s"'<>\\]+))/gi;
const GDRIVE_FILE_PATH_RE = /^\/file\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/i;

function isAllowedSocialUrl(url: URL): boolean {
  return isStandardPublicHttps(url) && SOCIAL_ALLOWED_HOSTS.has(url.hostname.toLowerCase());
}

function normalizePresetUrlFromText(cleaned: string): { url: string; kind: 'alight_share' | 'gdrive_file' } | null {
  const parsed = parseRequestedTargetUrl(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`);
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

function extractPresetUrlsFromRawText(
  text: string,
): Array<{ url: string; kind: 'alight_share' | 'gdrive_file' }> {
  if (!text) return [];
  const out: Array<{ url: string; kind: 'alight_share' | 'gdrive_file' }> = [];
  const seen = new Set<string>();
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

async function fetchSocialWithCookies(
  initialUrl: URL,
  timeoutMs: number,
): Promise<{ response: Response; finalUrl: URL; cookieHeader: string }> {
  let current = initialUrl;
  const cookies = new Map<string, string>();
  const collectCookies = (resp: Response) => {
    const hdrs = resp.headers as Headers & { getSetCookie?: () => string[] };
    const list = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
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
    let response: Response;
    try {
      const headers: Record<string, string> = {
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
      if (!location) {
        return { response, finalUrl: current, cookieHeader: buildCookieHeader() };
      }
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current, cookieHeader: buildCookieHeader() };
  }
  throw new Error('Terlalu banyak redirect saat membuka link video.');
}

async function verifyAlightCandidateServer(rawUrl: string): Promise<{
  ok: boolean;
  resolvedUrl?: string;
  preview?: ReturnType<typeof parseAlightHtmlPreview>;
  reason?: string;
}> {
  const target = parseRequestedTargetUrl(rawUrl);
  if (!target || !isAlightSharePage(target)) {
    return { ok: false, reason: 'Format link Alight Motion tidak valid.' };
  }
  try {
    const { response, finalUrl } = await fetchWithSafeRedirects(target, isAlightSharePage, 8_000);
    if (!response.ok || !buildAlightPackageUrl(finalUrl)) {
      return { ok: false, reason: `Link Alight Motion tidak tersedia (HTTP ${response.status}).` };
    }
    const html = await readTextCapped(response, MAX_SHARE_HTML_BYTES);
    if (!html) return { ok: false, reason: 'Halaman share AM melebihi batas ukuran.' };
    const preview = parseAlightHtmlPreview(html, finalUrl);
    if (!preview) return { ok: false, reason: 'Metadata preset tidak ditemukan pada halaman share.' };
    return { ok: true, resolvedUrl: finalUrl.toString(), preview };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Gagal memverifikasi link AM.' };
  }
}

async function handleResolveSocialRequest(rawUrl: string | null, res: DevResLike): Promise<void> {
  const target = parseRequestedTargetUrl(rawUrl);
  if (!target || !isAllowedSocialUrl(target)) {
    sendJson(res, 400, { error: 'URL harus berupa link video TikTok atau YouTube yang valid.' });
    return;
  }

  const host = target.hostname.toLowerCase();
  const isTikTok = host.includes('tiktok.com');
  const sources: Array<{ source: string; trustScore: number; text: string; authorHandle?: string }> = [];
  let authorHandle = '';
  let videoTitle = '';
  let commentsBlockedByPlatform = false;

  try {
    const { response, finalUrl, cookieHeader } = await fetchSocialWithCookies(target, 12_000);
    const html = await readTextCapped(response, MAX_SOCIAL_HTML_BYTES);

    if (isTikTok && html) {
      const rehydMatch = /<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
      if (rehydMatch?.[1]) {
        try {
          const data = JSON.parse(rehydMatch[1]) as Record<string, unknown>;
          const scope = (data.__DEFAULT_SCOPE__ ?? {}) as Record<string, unknown>;
          const detail = (scope['webapp.video-detail'] ?? {}) as Record<string, unknown>;
          const itemInfo = (detail.itemInfo ?? {}) as Record<string, unknown>;
          const item = (itemInfo.itemStruct ?? {}) as Record<string, unknown>;
          const desc = typeof item.desc === 'string' ? item.desc : '';
          const author = (item.author ?? {}) as Record<string, unknown>;
          authorHandle = typeof author.uniqueId === 'string' ? `@${author.uniqueId}` : '';
          videoTitle = desc.slice(0, 120);
          if (desc) {
            sources.push({ source: 'video_caption', trustScore: 75, text: desc, authorHandle });
          }
          const sig = typeof author.signature === 'string' ? author.signature : '';
          const bioLinkObj = (author.bioLink ?? {}) as Record<string, unknown>;
          const bioLink = typeof bioLinkObj.link === 'string' ? bioLinkObj.link : '';
          const combinedBio = [sig, bioLink].filter(Boolean).join('\n');
          if (combinedBio) {
            sources.push({ source: 'creator_bio', trustScore: 60, text: combinedBio, authorHandle });
          }
        } catch {
          // Ignore malformed JSON
        }
      }

      // Fallback caption via TikTok oEmbed if HTML didn't yield caption
      if (!sources.some((s) => s.source === 'video_caption')) {
        try {
          const oeCtrl = new AbortController();
          const oeTimer = setTimeout(() => oeCtrl.abort(), 5_000);
          const oeResp = await fetch(
            `https://www.tiktok.com/oembed?url=${encodeURIComponent(finalUrl.toString())}`,
            { signal: oeCtrl.signal, headers: { 'User-Agent': BROWSER_UA } },
          );
          clearTimeout(oeTimer);
          if (oeResp.ok) {
            const oe = (await oeResp.json()) as { title?: string; author_unique_id?: string };
            if (!authorHandle && oe.author_unique_id) authorHandle = `@${oe.author_unique_id}`;
            if (oe.title) {
              if (!videoTitle) videoTitle = oe.title.slice(0, 120);
              sources.push({ source: 'video_caption', trustScore: 75, text: oe.title, authorHandle });
            }
          }
        } catch {
          // ignore oEmbed failure
        }
      }

      // Fetch TikTok comments with browser headers + session cookies from video page
      const vidMatch = /\/(?:video|photo)\/(\d+)/.exec(finalUrl.pathname);
      if (vidMatch?.[1]) {
        try {
          const cCtrl = new AbortController();
          const cTimer = setTimeout(() => cCtrl.abort(), 7_000);
          const cHeaders: Record<string, string> = {
            'User-Agent': BROWSER_UA,
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
            Referer: finalUrl.toString(),
          };
          if (cookieHeader) cHeaders.Cookie = cookieHeader;
          const cResp = await fetch(
            `https://www.tiktok.com/api/comment/list/?aid=1988&aweme_id=${vidMatch[1]}&count=30&cursor=0`,
            {
              signal: cCtrl.signal,
              headers: cHeaders,
            },
          );
          clearTimeout(cTimer);
          const cJson = (await cResp.json()) as {
            status_code?: number;
            comments?: Array<{
              text?: string;
              stick_position?: number;
              is_author_digged?: boolean;
              user?: { unique_id?: string };
            }>;
          };
          if (Array.isArray(cJson.comments) && cJson.comments.length > 0) {
            const creatorUid = authorHandle.replace(/^@/, '').toLowerCase();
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
      const descMatch = /"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(html);
      if (descMatch?.[1]) {
        try {
          const desc = JSON.parse(`"${descMatch[1]}"`) as string;
          sources.push({ source: 'video_caption', trustScore: 75, text: desc });
        } catch {
          // ignore
        }
      }
    }

    // Sort by trustScore descending and deduplicate preset links (Alight Motion + Google Drive)
    sources.sort((a, b) => b.trustScore - a.trustScore);
    const orderedCandidates: Array<{
      url: string;
      kind: 'alight_share' | 'gdrive_file';
      source: string;
      trustScore: number;
      authorHandle?: string;
    }> = [];
    const seenUrls = new Set<string>();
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

    const audit: Array<{ url: string; kind: string; source: string; status: string; reason?: string; resolvedUrl?: string }> = [];
    let winner: {
      url: string;
      kind: 'alight_share' | 'gdrive_file';
      resolvedUrl: string;
      source: string;
      trustScore: number;
      preview: ReturnType<typeof parseAlightHtmlPreview>;
    } | null = null;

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

    sendJson(res, 200, {
      platform: isTikTok ? 'tiktok' : 'youtube',
      finalUrl: finalUrl.toString(),
      authorHandle,
      videoTitle,
      commentsBlockedByPlatform,
      candidates: orderedCandidates,
      winner,
      audit,
    });
  } catch (err) {
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'Gagal membaca halaman video sosial.',
    });
  }
}

function attachLocalApiMiddleware(
  middlewares: { use: (fn: (rawReq: unknown, rawRes: unknown, next: () => void) => void) => void },
): void {
  middlewares.use((rawReq: unknown, rawRes: unknown, next: () => void) => {
        const req = rawReq as DevReqLike;
        const res = rawRes as DevResLike;

        if (req.method !== 'GET' || !req.url) {
          next();
          return;
        }

        const parsedReqUrl = new URL(req.url, 'http://localhost');
        const pathname = parsedReqUrl.pathname;

        if (pathname === '/__local/link-preview') {
          void handleLinkPreviewRequest(parsedReqUrl.searchParams.get('url'), res);
          return;
        }

        if (pathname === '/__local/link-download') {
          void handleLinkDownloadRequest(parsedReqUrl.searchParams.get('url'), res);
          return;
        }

        if (pathname === '/__local/resolve-social') {
          void handleResolveSocialRequest(parsedReqUrl.searchParams.get('url'), res);
          return;
        }

        if (
          pathname !== '/__local/status' &&
          pathname !== '/__local/effects-catalog.json' &&
          pathname !== '/__local/sample.xml'
        ) {
          next();
          return;
        }

        void loadNodeFs()
          .then((fs) => {
            if (pathname === '/__local/status') {
              const hasCatalog = fs.existsSync(CATALOG_FILE_URL);
              const hasSample = fs.existsSync(SAMPLE_FILE_URL);
              const payload = hasSample
                ? { hasCatalog, hasSample, sampleName: SAMPLE_DISPLAY_NAME }
                : { hasCatalog, hasSample };
              sendJson(res, 200, payload);
              return;
            }

            if (pathname === '/__local/effects-catalog.json') {
              streamLocalFile(fs, CATALOG_FILE_URL, 'application/json; charset=utf-8', res);
              return;
            }

            if (pathname === '/__local/sample.xml') {
              streamLocalFile(fs, SAMPLE_FILE_URL, 'application/xml; charset=utf-8', res);
              return;
            }

            next();
          })
          .catch(() => {
            sendJson(res, 500, { error: 'Local asset middleware error' });
          });
  });
}

function webMotionLocalAssetsPlugin(): Plugin {
  return {
    name: 'web-motion-local-assets',
    configureServer(server) {
      attachLocalApiMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachLocalApiMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), webMotionLocalAssetsPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
              return 'vendor-react';
            }
            if (id.includes('/fflate/') || id.includes('/jsqr/') || id.includes('/mp4-muxer/')) {
              return 'vendor-media';
            }
            return 'vendor';
          }
          if (id.includes('/packages/am-render/')) {
            return 'engine-render';
          }
          return undefined;
        },
      },
    },
  },
});
