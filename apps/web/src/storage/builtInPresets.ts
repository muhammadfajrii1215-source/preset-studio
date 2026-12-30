import type { GalleryPresetRecord } from './presetGalleryDb.js';

function getBasePath(): string {
  const raw =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

function normalizeUrlKey(url?: string): string {
  return (url ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

const BASE = getBasePath();

/**
 * Curated real Alight Motion presets sourced from TikTok creators.
 * Preview videos & posters are bundled under `apps/web/public/presets/`.
 */
export const BUILT_IN_GALLERY_PRESETS: GalleryPresetRecord[] = [
  {
    id: 'builtin::satopreset',
    title: 'Aku Malu Malu',
    creatorHandle: '@satopreset',
    tiktokUrl: 'https://www.tiktok.com/@satopreset/video/7707877281619791124',
    sourceUrl: 'https://alightcreative.com/am/share/u/W0bxnexutxftAqW7Tgx6c8ExOkd2/p/2gyhGfEG2I-466f7ff41b265855',
    sourceName: 'satopreset.amproj',
    aspectLabel: '9:16',
    photoSlotCount: 3,
    durationMs: 14249,
    sceneCount: 2,
    favorite: false,
    createdAt: 4,
    lastUsedAt: 4,
    posterDataUrl: `${BASE}presets/satopreset.jpg`,
    previewVideoUrl: `${BASE}presets/satopreset.mp4`,
    isBuiltIn: true,
  },
  {
    id: 'builtin::surxzpreset',
    title: 'Oh Adek Sayang',
    creatorHandle: '@surxzpreset',
    tiktokUrl: 'https://www.tiktok.com/@surxzpreset/video/7718684923149782293',
    sourceUrl: 'https://alightcreative.com/am/share/u/byhkuZo051ffrGeIctxt2MeGu6C2/p/8gct4R38q2-02035021106af594',
    sourceName: 'surxzpreset.amproj',
    aspectLabel: '9:16',
    photoSlotCount: 6,
    durationMs: 19565,
    sceneCount: 1,
    favorite: false,
    createdAt: 3,
    lastUsedAt: 3,
    posterDataUrl: `${BASE}presets/surxzpreset.jpg`,
    previewVideoUrl: `${BASE}presets/surxzpreset.mp4`,
    isBuiltIn: true,
  },
  {
    id: 'builtin::fenxdzpreset',
    title: 'Kane Nih (Part 121)',
    creatorHandle: '@fenxdzpreset',
    tiktokUrl: 'https://www.tiktok.com/@fenxdzpreset/video/7720899943283707188',
    sourceUrl: 'https://alightcreative.com/am/share/u/xvb2cYYPksdmh7RTtqn3rUYH0hG3/p/KnACxvZR1U-506ed509a6d8091a',
    sourceName: 'fenxdzpreset.amproj',
    aspectLabel: '9:16',
    photoSlotCount: 4,
    durationMs: 16299,
    sceneCount: 2,
    favorite: false,
    createdAt: 2,
    lastUsedAt: 2,
    posterDataUrl: `${BASE}presets/fenxdzpreset.jpg`,
    previewVideoUrl: `${BASE}presets/fenxdzpreset.mp4`,
    isBuiltIn: true,
  },
  {
    id: 'builtin::dikssflyhigh',
    title: 'Kanee Tuh (Part 64)',
    creatorHandle: '@dikssflyhigh',
    tiktokUrl: 'https://www.tiktok.com/@dikssflyhigh/video/7720488332249156884',
    sourceUrl: 'https://alightcreative.com/am/share/u/lOkyYSkEubRvh4doazDdPw1ttNg2/p/g6R01q4olj-314836578db6af1f',
    sourceName: 'dikssflyhigh.amproj',
    aspectLabel: '9:16',
    photoSlotCount: 3,
    durationMs: 29465,
    sceneCount: 1,
    favorite: false,
    createdAt: 1,
    lastUsedAt: 1,
    posterDataUrl: `${BASE}presets/dikssflyhigh.jpg`,
    previewVideoUrl: `${BASE}presets/dikssflyhigh.mp4`,
    isBuiltIn: true,
  },
];

export function findBuiltInPresetBySourceUrl(sourceUrl?: string): GalleryPresetRecord | undefined {
  const key = normalizeUrlKey(sourceUrl);
  if (!key) return undefined;
  return BUILT_IN_GALLERY_PRESETS.find((b) => normalizeUrlKey(b.sourceUrl) === key);
}

/**
 * Merges IndexedDB user records with built-in curated presets without duplicates.
 * Preserves cached packageBytes, favorite state, lastUsedAt, and custom previewVideoBlob.
 */
export function mergeWithBuiltInPresets(userItems: GalleryPresetRecord[]): GalleryPresetRecord[] {
  const matchedUserIds = new Set<string>();
  const mergedBuiltIns: GalleryPresetRecord[] = BUILT_IN_GALLERY_PRESETS.map((builtIn) => {
    const builtInUrlKey = normalizeUrlKey(builtIn.sourceUrl);
    const match = userItems.find(
      (u) => u.id === builtIn.id || (builtInUrlKey !== '' && normalizeUrlKey(u.sourceUrl) === builtInUrlKey),
    );
    if (!match) return builtIn;
    matchedUserIds.add(match.id);
    return {
      ...match,
      ...builtIn,
      favorite: match.favorite,
      lastUsedAt: Math.max(builtIn.lastUsedAt, match.lastUsedAt),
      createdAt: Math.min(builtIn.createdAt, match.createdAt || builtIn.createdAt),
      packageBytes: match.packageBytes,
      previewVideoBlob: match.previewVideoBlob,
      posterDataUrl: builtIn.posterDataUrl ?? match.posterDataUrl,
      previewVideoUrl: builtIn.previewVideoUrl,
      isBuiltIn: true,
    };
  });

  const extraUserItems = userItems.filter((u) => !matchedUserIds.has(u.id));
  return [...mergedBuiltIns, ...extraUserItems];
}
