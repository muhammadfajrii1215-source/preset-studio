import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_GALLERY_PRESETS,
  findBuiltInPresetBySourceUrl,
  mergeWithBuiltInPresets,
} from './builtInPresets.js';
import type { GalleryPresetRecord } from './presetGalleryDb.js';

describe('builtInPresets', () => {
  it('defines 4 curated real Alight Motion presets with bundled preview assets', () => {
    expect(BUILT_IN_GALLERY_PRESETS).toHaveLength(4);
    for (const preset of BUILT_IN_GALLERY_PRESETS) {
      expect(preset.isBuiltIn).toBe(true);
      expect(preset.sourceUrl).toMatch(/^https:\/\/alightcreative\.com\/am\/share\/u\/.+\/p\/.+$/);
      expect(preset.previewVideoUrl).toMatch(/presets\/.+\.mp4$/);
      expect(preset.posterDataUrl).toMatch(/presets\/.+\.jpg$/);
      expect(preset.creatorHandle).toMatch(/^@/);
      expect(preset.photoSlotCount).toBeGreaterThanOrEqual(1);
      expect(preset.durationMs).toBeGreaterThan(1000);
    }
  });

  it('finds built-in presets by normalized sourceUrl', () => {
    const found = findBuiltInPresetBySourceUrl(
      'https://alightcreative.com/am/share/u/W0bxnexutxftAqW7Tgx6c8ExOkd2/p/2gyhGfEG2I-466f7ff41b265855/',
    );
    expect(found?.id).toBe('builtin::satopreset');
  });

  it('merges user cached records without duplicating built-in presets', () => {
    const cachedBytes = new Uint8Array([1, 2, 3]).buffer;
    const userItems: GalleryPresetRecord[] = [
      {
        id: 'https://alightcreative.com/am/share/u/w0bxnexutxftaqw7tgx6c8exokd2/p/2gyhgfeg2i-466f7ff41b265855::9:16',
        title: 'prejet kei 9:16',
        sourceUrl: 'https://alightcreative.com/am/share/u/W0bxnexutxftAqW7Tgx6c8ExOkd2/p/2gyhGfEG2I-466f7ff41b265855',
        sourceName: 'prejet.zip',
        aspectLabel: '9:16',
        photoSlotCount: 3,
        durationMs: 14249,
        sceneCount: 2,
        favorite: true,
        createdAt: 1000,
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

    const merged = mergeWithBuiltInPresets(userItems);
    expect(merged).toHaveLength(5);

    const sato = merged.find((p) => p.id === 'builtin::satopreset');
    expect(sato).toBeDefined();
    expect(sato?.favorite).toBe(true);
    expect(sato?.lastUsedAt).toBe(999999);
    expect(sato?.packageBytes).toBe(cachedBytes);
    expect(sato?.title).toBe('Aku Malu Malu');
    expect(sato?.isBuiltIn).toBe(true);
    expect(sato?.previewVideoUrl).toMatch(/satopreset\.mp4$/);

    expect(merged.some((p) => p.id === 'custom-user-preset')).toBe(true);
  });
});
