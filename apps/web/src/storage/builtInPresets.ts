import type { GalleryPresetRecord } from './presetGalleryDb.js';
import { resolveLinkProxyConfig } from '../import/projectLink.js';

export interface CatalogQueryParams {
  page?: number;
  limit?: number;
  ratio?: 'all' | '9:16' | '1:1';
  photos?: 'all' | '1' | '2-3' | '4+';
  q?: string;
}

export interface CatalogPageResult {
  items: GalleryPresetRecord[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}

function normalizeUrlKey(url?: string): string {
  return (url ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

/**
 * Resolves the production catalog API base URL.
 * Prefers `VITE_CATALOG_API_URL`, then falls back to `resolveLinkProxyConfig().baseUrl`
 * (set via `VITE_LINK_PROXY_URL` or user's custom proxy URL).
 */
export function resolveCatalogApiBaseUrl(): string {
  const envCatalog =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_CATALOG_API_URL === 'string'
      ? import.meta.env.VITE_CATALOG_API_URL.trim().replace(/\/+$/, '')
      : '';
  if (envCatalog) return envCatalog;

  const proxyCfg = resolveLinkProxyConfig();
  if (proxyCfg.baseUrl) {
    return proxyCfg.baseUrl.replace(/\/+$/, '');
  }
  return '';
}

/**
 * Fetches paginated published presets from the Cloudflare Worker + D1 catalog API.
 * Gracefully returns an empty page when no catalog backend is configured (e.g., fresh local OSS clone).
 */
export async function fetchServerCatalog(
  params: CatalogQueryParams = {},
  options: { baseUrl?: string; signal?: AbortSignal } = {},
): Promise<CatalogPageResult> {
  const baseUrl = (options.baseUrl ?? resolveCatalogApiBaseUrl()).replace(/\/+$/, '');
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(60, Math.max(1, params.limit ?? 24));

  if (!baseUrl) {
    return { items: [], page, limit, total: 0, hasMore: false };
  }

  const query = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (params.ratio && params.ratio !== 'all') query.set('ratio', params.ratio);
  if (params.photos && params.photos !== 'all') query.set('photos', params.photos);
  if (params.q && params.q.trim()) query.set('q', params.q.trim());

  try {
    const resp = await fetch(`${baseUrl}/api/catalog?${query.toString()}`, {
      signal: options.signal,
    });
    if (!resp.ok) {
      return { items: [], page, limit, total: 0, hasMore: false };
    }
    const data = (await resp.json()) as Partial<CatalogPageResult>;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const items: GalleryPresetRecord[] = rawItems.map((item) => ({
      ...item,
      slug: item.slug,
      likeCount: Math.max(0, Number(item.likeCount ?? 0)),
      isBuiltIn: true,
      favorite: Boolean(item.favorite),
    }));
    const total = Number(data.total ?? items.length);
    return {
      items,
      page: Number(data.page ?? page),
      limit: Number(data.limit ?? limit),
      total,
      hasMore: Boolean(data.hasMore),
    };
  } catch {
    return { items: [], page, limit, total: 0, hasMore: false };
  }
}

export function findCatalogPresetBySourceUrl(
  catalogItems: GalleryPresetRecord[],
  sourceUrl?: string,
): GalleryPresetRecord | undefined {
  const key = normalizeUrlKey(sourceUrl);
  if (!key) return undefined;
  return catalogItems.find((b) => normalizeUrlKey(b.sourceUrl) === key);
}

const LIKED_PRESETS_STORAGE_KEY = 'sts_liked_presets';
let memoryLikedPresetIds: Set<string> | null = null;

function hasSavedLikedStore(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LIKED_PRESETS_STORAGE_KEY) !== null;
    }
  } catch {
    // ignore storage restrictions
  }
  return memoryLikedPresetIds !== null;
}

/**
 * Returns the synchronously persisted set of preset IDs liked on this device.
 */
export function getSavedLikedPresetIds(): Set<string> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LIKED_PRESETS_STORAGE_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.filter((v): v is string => typeof v === 'string'));
        }
      }
    }
  } catch {
    // ignore parse/storage errors
  }
  return memoryLikedPresetIds ? new Set(memoryLikedPresetIds) : new Set();
}

/**
 * Synchronously persists a preset's liked state so UI never reverts due to stale async IndexedDB reads.
 */
export function setSavedLikedPresetId(id: string, liked: boolean): Set<string> {
  const next = getSavedLikedPresetIds();
  if (liked) {
    next.add(id);
  } else {
    next.delete(id);
  }
  memoryLikedPresetIds = new Set(next);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LIKED_PRESETS_STORAGE_KEY, JSON.stringify(Array.from(next)));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

function isLegacyLocalPresetAssetUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  return /(?:^|\/)presets\/[^/?#]+\.(?:jpe?g|png|webp|mp4|webm)(?:[?#]|$)/i.test(trimmed);
}

/**
 * Merges server catalog items with IndexedDB user records without duplicates.
 * Absorbs ALL legacy/duplicate local records matching each catalog item's id, sourceUrl, or handle+title,
 * drops stale pre-migration built-in entries referencing removed `/presets/*` paths,
 * and preserves cached packageBytes, favorite state, lastUsedAt, and custom previewVideoBlob.
 */
export function mergeWithCatalogPresets(
  catalogItems: GalleryPresetRecord[],
  userItems: GalleryPresetRecord[],
): GalleryPresetRecord[] {
  const matchedUserIds = new Set<string>();
  const savedLiked = getSavedLikedPresetIds();
  const hasSavedStore = hasSavedLikedStore();
  const catalogUrlKeys = new Set(
    catalogItems.map((c) => normalizeUrlKey(c.sourceUrl)).filter(Boolean),
  );

  const mergedCatalog: GalleryPresetRecord[] = catalogItems.map((remote) => {
    const remoteUrlKey = normalizeUrlKey(remote.sourceUrl);
    const matches = userItems
      .filter(
        (u) =>
          u.id === remote.id ||
          (remoteUrlKey !== '' && normalizeUrlKey(u.sourceUrl) === remoteUrlKey) ||
          Boolean(
            u.isBuiltIn &&
              remote.creatorHandle &&
              u.creatorHandle === remote.creatorHandle &&
              u.title === remote.title,
          ),
      )
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt);

    if (matches.length === 0) {
      return {
        ...remote,
        favorite: hasSavedStore ? savedLiked.has(remote.id) : Boolean(remote.favorite),
      };
    }
    for (const m of matches) matchedUserIds.add(m.id);

    const latest = matches[0]!;
    const bestPackageBytes = matches.find((m) => m.packageBytes)?.packageBytes;
    const bestPreviewBlob = matches.find((m) => m.previewVideoBlob)?.previewVideoBlob;
    const earliestCreatedAt = Math.min(
      remote.createdAt,
      ...matches.map((m) => m.createdAt || remote.createdAt),
    );
    const latestUsedAt = Math.max(remote.lastUsedAt, ...matches.map((m) => m.lastUsedAt));

    const safePoster =
      remote.posterDataUrl ??
      (latest.posterDataUrl && !isLegacyLocalPresetAssetUrl(latest.posterDataUrl)
        ? latest.posterDataUrl
        : undefined);

    return {
      ...latest,
      ...remote,
      favorite: hasSavedStore
        ? savedLiked.has(remote.id)
        : savedLiked.has(remote.id) || matches.some((m) => m.favorite),
      lastUsedAt: latestUsedAt,
      createdAt: earliestCreatedAt,
      packageBytes: bestPackageBytes,
      previewVideoBlob: bestPreviewBlob,
      posterDataUrl: safePoster,
      previewVideoUrl: remote.previewVideoUrl,
      slug: remote.slug,
      likeCount: Math.max(0, Number(remote.likeCount ?? 0)),
      isBuiltIn: true,
    };
  });

  // Drop unmatched stale pre-migration built-ins and deduplicate remaining user records by id/sourceUrl
  const candidates = userItems
    .filter((u) => {
      if (matchedUserIds.has(u.id)) return false;
      if (u.isBuiltIn) return false;
      const urlKey = normalizeUrlKey(u.sourceUrl);
      if (urlKey && catalogUrlKeys.has(urlKey)) return false;
      return true;
    })
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);

  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const extraUserItems: GalleryPresetRecord[] = [];
  for (const item of candidates) {
    if (seenIds.has(item.id)) continue;
    const urlKey = normalizeUrlKey(item.sourceUrl);
    if (urlKey && seenUrls.has(urlKey)) continue;
    seenIds.add(item.id);
    if (urlKey) seenUrls.add(urlKey);
    extraUserItems.push({
      ...item,
      posterDataUrl: isLegacyLocalPresetAssetUrl(item.posterDataUrl)
        ? undefined
        : item.posterDataUrl,
      previewVideoUrl: isLegacyLocalPresetAssetUrl(item.previewVideoUrl)
        ? undefined
        : item.previewVideoUrl,
    });
  }

  return [...mergedCatalog, ...extraUserItems];
}

const VOTER_STORAGE_KEY = 'sts_voter_id';
let memoryVoterId: string | null = null;

/**
 * Returns a persistent anonymous voter ID stored in localStorage (with in-memory fallback).
 * The server hashes this ID with SHA-256 before storing in D1 `preset_likes`.
 */
export function getOrCreateVoterId(): string {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(VOTER_STORAGE_KEY)?.trim();
      if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) {
        return existing;
      }
      const next =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(VOTER_STORAGE_KEY, next);
      return next;
    }
  } catch {
    // ignore storage restrictions
  }
  if (!memoryVoterId) {
    memoryVoterId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
  return memoryVoterId;
}

/**
 * Toggles a preset like on the Cloudflare D1 catalog backend.
 * Returns the authoritative server count, or null if backend is unconfigured or offline.
 */
export async function toggleServerPresetLike(
  slug: string,
  liked: boolean,
  options: { baseUrl?: string } = {},
): Promise<{ slug: string; liked: boolean; likeCount: number } | null> {
  const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const baseUrl = (options.baseUrl ?? resolveCatalogApiBaseUrl()).replace(/\/+$/, '');
  if (!cleanSlug || !baseUrl) return null;

  try {
    const resp = await fetch(`${baseUrl}/api/presets/${encodeURIComponent(cleanSlug)}/like`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Voter-Id': getOrCreateVoterId(),
      },
      body: JSON.stringify({ liked }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok?: boolean;
      slug?: string;
      liked?: boolean;
      likeCount?: number;
    };
    return {
      slug: data.slug ?? cleanSlug,
      liked: Boolean(data.liked ?? liked),
      likeCount: Math.max(0, Number(data.likeCount ?? 0)),
    };
  } catch {
    return null;
  }
}
