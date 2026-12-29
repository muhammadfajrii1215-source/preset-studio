import { describe, expect, it } from 'vitest';
import {
  buildGalleryPresetId,
  filterAndSortGalleryPresets,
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

    expect(filterAndSortGalleryPresets(items, {}).map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(filterAndSortGalleryPresets(items, { aspect: '9:16', photoBucket: '2-3' }).map((i) => i.id)).toEqual(['a']);
    expect(filterAndSortGalleryPresets(items, { photoBucket: '4+' }).map((i) => i.id)).toEqual(['c']);
    expect(filterAndSortGalleryPresets(items, { onlyFavorites: true }).map((i) => i.id)).toEqual(['b']);
    expect(filterAndSortGalleryPresets(items, { query: 'chisato' }).map((i) => i.id)).toEqual(['a']);
  });
});
