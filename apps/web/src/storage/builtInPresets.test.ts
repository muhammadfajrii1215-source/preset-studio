import { describe, expect, it, vi } from 'vitest';
import {
  fetchServerCatalog,
  findCatalogPresetBySourceUrl,
  mergeWithCatalogPresets,
} from './builtInPresets.js';
import type { GalleryPresetRecord } from './presetGalleryDb.js';

const sampleCatalogItem: GalleryPresetRecord = {
  id: 'catalog::satopreset',
  title: 'Aku Malu Malu',
  creatorHandle: '@satopreset',
  sourceUrl: 'https://alightcreative.com/am/share/u/W0bxnexutxftAqW7Tgx6c8ExOkd2/p/2gyhGfEG2I-466f7ff41b265855',
  sourceName: 'satopreset.amproj',
  aspectLabel: '9:16',
  photoSlotCount: 3,
  durationMs: 14249,
  sceneCount: 2,
  favorite: false,
  createdAt: 1000,
  lastUsedAt: 1000,
  posterDataUrl: 'https://api.example.com/media/presets/satopreset/cover.webp',
  previewVideoUrl: 'https://api.example.com/media/presets/satopreset/preview.mp4',
  isBuiltIn: true,
};

describe('server catalog helpers', () => {
  it('returns empty page when no catalog base URL is configured (fresh OSS clone)', async () => {
    const res = await fetchServerCatalog({ page: 1, limit: 24 }, { baseUrl: '' });
    expect(res.items).toEqual([]);
    expect(res.total).toBe(0);
    expect(res.hasMore).toBe(false);
  });

  it('fetches paginated catalog from configured server API', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [sampleCatalogItem],
        page: 1,
        limit: 24,
        total: 1,
        hasMore: false,
      }),
    });
    vi.stubGlobal('fetch', mockFetch);
    try {
      const res = await fetchServerCatalog(
        { page: 1, limit: 24, ratio: '9:16' },
        { baseUrl: 'https://api.example.com' },
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(String(mockFetch.mock.calls[0]?.[0])).toContain('https://api.example.com/api/catalog?page=1&limit=24&ratio=9%3A16');
      expect(res.items).toHaveLength(1);
      expect(res.items[0]?.isBuiltIn).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('finds catalog presets by normalized sourceUrl and merges user cache without duplicates', () => {
    const found = findCatalogPresetBySourceUrl(
      [sampleCatalogItem],
      'https://alightcreative.com/am/share/u/W0bxnexutxftAqW7Tgx6c8ExOkd2/p/2gyhGfEG2I-466f7ff41b265855/',
    );
    expect(found?.id).toBe('catalog::satopreset');

    const cachedBytes = new Uint8Array([1, 2, 3]).buffer;
    const userItems: GalleryPresetRecord[] = [
      {
        id: 'legacy-id',
        title: 'prejet kei 9:16',
        sourceUrl: sampleCatalogItem.sourceUrl,
        sourceName: 'prejet.zip',
        aspectLabel: '9:16',
        photoSlotCount: 3,
        durationMs: 14249,
        sceneCount: 2,
        favorite: true,
        createdAt: 500,
        lastUsedAt: 999999,
        packageBytes: cachedBytes,
      },
      {
        id: 'custom-user-preset',
        title: 'Custom User Edit',
        sourceName: 'custom.xml',
        aspectLabel: '1:1',
        photoSlotCount: 2,
        durationMs: 5000,
        sceneCount: 1,
        favorite: false,
        createdAt: 500,
        lastUsedAt: 600,
      },
    ];

    const merged = mergeWithCatalogPresets([sampleCatalogItem], userItems);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.id).toBe('catalog::satopreset');
    expect(merged[0]?.favorite).toBe(true);
    expect(merged[0]?.packageBytes).toBe(cachedBytes);
    expect(merged[1]?.id).toBe('custom-user-preset');
  });

  it('absorbs multiple legacy duplicates for the same catalog preset and drops stale /presets/* built-ins', () => {
    const cachedBytes = new Uint8Array([9, 8, 7]).buffer;
    const userItems: GalleryPresetRecord[] = [
      {
        id: 'builtin::satopreset',
        title: 'Aku Malu Malu',
        creatorHandle: '@satopreset',
        sourceUrl: sampleCatalogItem.sourceUrl,
        sourceName: 'satopreset.amproj',
        aspectLabel: '9:16',
        photoSlotCount: 3,
        durationMs: 14249,
        sceneCount: 2,
        favorite: true,
        createdAt: 400,
        lastUsedAt: 8000,
        posterDataUrl: '/preset-studio/presets/satopreset.jpg',
        previewVideoUrl: '/preset-studio/presets/satopreset.mp4',
        isBuiltIn: true,
      },
      {
        id: `${sampleCatalogItem.sourceUrl?.toLowerCase()}::9:16`,
        title: 'Aku Malu Malu',
        sourceUrl: `${sampleCatalogItem.sourceUrl}/`,
        sourceName: 'satopreset.amproj',
        aspectLabel: '9:16',
        photoSlotCount: 3,
        durationMs: 14249,
        sceneCount: 2,
        favorite: false,
        createdAt: 600,
        lastUsedAt: 9500,
        posterDataUrl: 'https://muhammadfajrii1215-source.github.io/preset-studio/presets/satopreset.jpg',
        packageBytes: cachedBytes,
      },
      {
        id: 'builtin::removed-preset',
        title: 'Old Removed Preset',
        sourceName: 'old.amproj',
        aspectLabel: '9:16',
        photoSlotCount: 3,
        durationMs: 10000,
        sceneCount: 1,
        favorite: false,
        createdAt: 100,
        lastUsedAt: 200,
        posterDataUrl: '/preset-studio/presets/old.jpg',
        isBuiltIn: true,
      },
      {
        id: 'custom-user-keep',
        title: 'My Own XML',
        sourceName: 'mine.xml',
        aspectLabel: '9:16',
        photoSlotCount: 1,
        durationMs: 4000,
        sceneCount: 1,
        favorite: false,
        createdAt: 300,
        lastUsedAt: 400,
        posterDataUrl: '/preset-studio/presets/legacy-broken.jpg',
      },
    ];

    const merged = mergeWithCatalogPresets([sampleCatalogItem], userItems);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.id).toBe('catalog::satopreset');
    expect(merged[0]?.favorite).toBe(true);
    expect(merged[0]?.packageBytes).toBe(cachedBytes);
    expect(merged[0]?.posterDataUrl).toBe(sampleCatalogItem.posterDataUrl);
    expect(merged[0]?.previewVideoUrl).toBe(sampleCatalogItem.previewVideoUrl);
    expect(merged[1]?.id).toBe('custom-user-keep');
    expect(merged[1]?.posterDataUrl).toBeUndefined();
  });
});
