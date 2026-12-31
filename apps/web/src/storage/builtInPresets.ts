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

/**
 * Merges server catalog items with IndexedDB user records without duplicates.
 * Preserves cached packageBytes, favorite state, lastUsedAt, and custom previewVideoBlob.
 */
export function mergeWithCatalogPresets(
  catalogItems: GalleryPresetRecord[],
  userItems: GalleryPresetRecord[],
): GalleryPresetRecord[] {
  const matchedUserIds = new Set<string>();
  const mergedCatalog: GalleryPresetRecord[] = catalogItems.map((remote) => {
    const remoteUrlKey = normalizeUrlKey(remote.sourceUrl);
    const match = userItems.find(
      (u) => u.id === remote.id || (remoteUrlKey !== '' && normalizeUrlKey(u.sourceUrl) === remoteUrlKey),
    );
    if (!match) return remote;
    matchedUserIds.add(match.id);
    return {
      ...match,
      ...remote,
      favorite: match.favorite,
      lastUsedAt: Math.max(remote.lastUsedAt, match.lastUsedAt),
      createdAt: Math.min(remote.createdAt, match.createdAt || remote.createdAt),
      packageBytes: match.packageBytes,
      previewVideoBlob: match.previewVideoBlob,
      posterDataUrl: remote.posterDataUrl ?? match.posterDataUrl,
      previewVideoUrl: remote.previewVideoUrl,
      isBuiltIn: true,
    };
  });

  const extraUserItems = userItems.filter((u) => !matchedUserIds.has(u.id));
  return [...mergedCatalog, ...extraUserItems];
}
