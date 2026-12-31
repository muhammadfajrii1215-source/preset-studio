export interface GalleryPresetRecord {
  id: string;
  slug?: string;
  title: string;
  sourceUrl?: string;
  sourceName: string;
  aspectLabel: string;
  photoSlotCount: number;
  durationMs: number;
  sceneCount: number;
  favorite: boolean;
  likeCount?: number;
  createdAt: number;
  lastUsedAt: number;
  posterDataUrl?: string;
  previewVideoBlob?: Blob;
  previewVideoUrl?: string;
  creatorHandle?: string;
  tiktokUrl?: string;
  isBuiltIn?: boolean;
  packageBytes?: ArrayBuffer;
}

export interface GalleryFilterOptions {
  query?: string;
  aspect?: 'all' | '9:16' | '1:1' | 'other';
  photoBucket?: 'all' | '1' | '2-3' | '4+';
  onlyFavorites?: boolean;
}

const DB_NAME = 'preset-studio-gallery-v1';
const DB_VERSION = 1;
const STORE_NAME = 'presets';

/** In-memory fallback when IndexedDB is unavailable (e.g. strict private iframe or tests) */
const memoryFallback = new Map<string, GalleryPresetRecord>();

export function buildGalleryPresetId(input: {
  sourceUrl?: string;
  sourceName: string;
  title: string;
  aspectLabel: string;
}): string {
  const base = (input.sourceUrl?.trim() || `${input.sourceName}::${input.title}`)
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return `${base}::${input.aspectLabel}`;
}

export function filterAndSortGalleryPresets(
  items: GalleryPresetRecord[],
  filter: GalleryFilterOptions,
): GalleryPresetRecord[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  return items
    .filter((item) => {
      if (filter.onlyFavorites && !item.favorite) return false;
      if (filter.aspect && filter.aspect !== 'all') {
        if (filter.aspect === 'other') {
          if (item.aspectLabel === '9:16' || item.aspectLabel === '1:1') return false;
        } else if (item.aspectLabel !== filter.aspect) {
          return false;
        }
      }
      if (filter.photoBucket && filter.photoBucket !== 'all') {
        if (filter.photoBucket === '1' && item.photoSlotCount !== 1) return false;
        if (filter.photoBucket === '2-3' && (item.photoSlotCount < 2 || item.photoSlotCount > 3)) {
          return false;
        }
        if (filter.photoBucket === '4+' && item.photoSlotCount < 4) return false;
      }
      if (q) {
        const hay = `${item.title} ${item.sourceName} ${item.aspectLabel} ${item.photoSlotCount} foto`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
      return a.id.localeCompare(b.id);
    });
}

function openGalleryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listGalleryPresets(): Promise<GalleryPresetRecord[]> {
  const db = await openGalleryDb();
  if (!db) {
    return Array.from(memoryFallback.values());
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as GalleryPresetRecord[]) ?? []);
      req.onerror = () => resolve(Array.from(memoryFallback.values()));
    } catch {
      resolve(Array.from(memoryFallback.values()));
    }
  });
}

export async function getGalleryPreset(id: string): Promise<GalleryPresetRecord | null> {
  const db = await openGalleryDb();
  if (!db) return memoryFallback.get(id) ?? null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as GalleryPresetRecord) ?? null);
      req.onerror = () => resolve(memoryFallback.get(id) ?? null);
    } catch {
      resolve(memoryFallback.get(id) ?? null);
    }
  });
}

const MAX_CACHED_PACKAGES = 12;
const MAX_CACHED_PACKAGE_BYTES = 120 * 1024 * 1024; // 120 MiB

/**
 * Pure LRU eviction helper: strips `packageBytes` from the oldest `lastUsedAt` records
 * once cached package count or total bytes exceed browser-safe limits.
 * Preserves metadata, posters, and favorite flags.
 */
export function selectIdsForPackageEviction(
  items: GalleryPresetRecord[],
  maxPackages = MAX_CACHED_PACKAGES,
  maxTotalBytes = MAX_CACHED_PACKAGE_BYTES,
): string[] {
  const withBytes = items
    .filter((i) => i.packageBytes && i.packageBytes.byteLength > 0)
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);

  const evictIds: string[] = [];
  let runningBytes = 0;
  for (let idx = 0; idx < withBytes.length; idx++) {
    const rec = withBytes[idx]!;
    const size = rec.packageBytes!.byteLength;
    if (idx < maxPackages && runningBytes + size <= maxTotalBytes) {
      runningBytes += size;
    } else {
      evictIds.push(rec.id);
    }
  }
  return evictIds;
}

async function enforceGalleryPackageCacheLimit(
  maxPackages = MAX_CACHED_PACKAGES,
  maxTotalBytes = MAX_CACHED_PACKAGE_BYTES,
): Promise<void> {
  const all = await listGalleryPresets();
  const evictIds = selectIdsForPackageEviction(all, maxPackages, maxTotalBytes);
  if (evictIds.length === 0) return;

  const db = await openGalleryDb();
  for (const id of evictIds) {
    const mem = memoryFallback.get(id);
    if (mem) {
      memoryFallback.set(id, { ...mem, packageBytes: undefined });
    }
    if (!db) continue;
    const target = all.find((x) => x.id === id);
    if (!target) continue;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ ...target, packageBytes: undefined });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

export async function upsertGalleryPreset(
  incoming: Omit<GalleryPresetRecord, 'createdAt' | 'favorite'> & {
    favorite?: boolean;
    createdAt?: number;
  },
): Promise<GalleryPresetRecord> {
  const existing = await getGalleryPreset(incoming.id);
  const merged: GalleryPresetRecord = {
    ...existing,
    ...incoming,
    favorite: incoming.favorite ?? existing?.favorite ?? false,
    createdAt: existing?.createdAt ?? incoming.createdAt ?? Date.now(),
    posterDataUrl: incoming.posterDataUrl ?? existing?.posterDataUrl,
    previewVideoBlob: incoming.previewVideoBlob ?? existing?.previewVideoBlob,
    previewVideoUrl: incoming.previewVideoUrl ?? existing?.previewVideoUrl,
    creatorHandle: incoming.creatorHandle ?? existing?.creatorHandle,
    tiktokUrl: incoming.tiktokUrl ?? existing?.tiktokUrl,
    isBuiltIn: incoming.isBuiltIn ?? existing?.isBuiltIn,
    packageBytes: incoming.packageBytes ?? existing?.packageBytes,
  };

  memoryFallback.set(merged.id, merged);
  const db = await openGalleryDb();
  if (!db) {
    await enforceGalleryPackageCacheLimit();
    return merged;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(merged);
      tx.oncomplete = () => {
        void enforceGalleryPackageCacheLimit().finally(() => resolve(merged));
      };
      tx.onerror = () => resolve(merged);
    } catch {
      resolve(merged);
    }
  });
}

export async function updateGalleryPresetPreviewVideo(
  id: string,
  previewVideoBlob: Blob,
): Promise<GalleryPresetRecord | null> {
  const existing = await getGalleryPreset(id);
  if (!existing) return null;
  return upsertGalleryPreset({
    ...existing,
    previewVideoBlob,
    lastUsedAt: Date.now(),
  });
}

export async function toggleGalleryPresetFavorite(id: string): Promise<GalleryPresetRecord | null> {
  const existing = await getGalleryPreset(id);
  if (!existing) return null;
  return upsertGalleryPreset({
    ...existing,
    favorite: !existing.favorite,
  });
}

export async function deleteGalleryPreset(id: string): Promise<void> {
  memoryFallback.delete(id);
  const db = await openGalleryDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
