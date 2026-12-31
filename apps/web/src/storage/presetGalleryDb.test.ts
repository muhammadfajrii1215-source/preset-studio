import { describe, expect, it } from 'vitest';
import {
  buildGalleryPresetId,
  filterAndSortGalleryPresets,
  selectIdsForPackageEviction,
  type GalleryPresetRecord,
} from './presetGalleryDb.js';

function makeRecord(partial: Partial<GalleryPresetRecord> & { id: string }): GalleryPresetRecord {
  return {
    title: 'Preset Sample',
    sourceName: 'sample.zip',
    aspectLabel: '9:16',
    photoSlotCount: 3,
    durationMs: 14000,
    sceneCount: 1,
    favorite: false,
    createdAt: 1000,
    lastUsedAt: 1000,
    ...partial,
  };
}

describe('presetGalleryDb helpers', () => {
  it('builds stable deduplicated IDs per source and aspect ratio', () => {
    const id1 = buildGalleryPresetId({
      sourceUrl: 'https://alightcreative.com/am/share/u/abc/p/123',
      sourceName: 'projectfiles.zip',
      title: 'Project chisato #5',
      aspectLabel: '9:16',
    });
    const id2 = buildGalleryPresetId({
      sourceUrl: 'https://alightcreative.com/am/share/u/abc/p/123',
      sourceName: 'other.zip',
      title: 'Project chisato #5',
      aspectLabel: '9:16',
    });
    const id3 = buildGalleryPresetId({
      sourceUrl: 'https://alightcreative.com/am/share/u/abc/p/123',
      sourceName: 'projectfiles.zip',
      title: 'Project chisato #5',
      aspectLabel: '1:1',
    });
    expect(id1).toBe(id2);
    expect(id1).not.toBe(id3);
  });

  it('filters by aspect, photo slot bucket, favorites, and search query while sorting favorites first', () => {
    const items: GalleryPresetRecord[] = [
      makeRecord({ id: 'a', title: 'Chisato JJ', aspectLabel: '9:16', photoSlotCount: 3, lastUsedAt: 200 }),
      makeRecord({ id: 'b', title: 'Anime Square', aspectLabel: '1:1', photoSlotCount: 1, favorite: true, lastUsedAt: 100 }),
      makeRecord({ id: 'c', title: 'Dump 5 Foto', aspectLabel: '9:16', photoSlotCount: 5, lastUsedAt: 500 }),
    ];

    expect(filterAndSortGalleryPresets(items, {}).map((i) => i.id)).toEqual(['c', 'a', 'b']);
    expect(filterAndSortGalleryPresets(items, { aspect: '9:16', photoBucket: '2-3' }).map((i) => i.id)).toEqual(['a']);
    expect(filterAndSortGalleryPresets(items, { photoBucket: '4+' }).map((i) => i.id)).toEqual(['c']);
    expect(filterAndSortGalleryPresets(items, { onlyFavorites: true }).map((i) => i.id)).toEqual(['b']);
    expect(filterAndSortGalleryPresets(items, { query: 'chisato' }).map((i) => i.id)).toEqual(['a']);
  });

  it('evicts oldest cached packageBytes via LRU when count or total byte limits are exceeded', () => {
    const items: GalleryPresetRecord[] = [
      makeRecord({ id: 'newest', lastUsedAt: 300, packageBytes: new Uint8Array(60).buffer }),
      makeRecord({ id: 'middle', lastUsedAt: 200, packageBytes: new Uint8Array(60).buffer }),
      makeRecord({ id: 'oldest', lastUsedAt: 100, packageBytes: new Uint8Array(60).buffer }),
      makeRecord({ id: 'no-bytes', lastUsedAt: 50 }),
    ];
    expect(selectIdsForPackageEviction(items, 2, 1000)).toEqual(['oldest']);
    expect(selectIdsForPackageEviction(items, 10, 100)).toEqual(['middle', 'oldest']);
  });
});
