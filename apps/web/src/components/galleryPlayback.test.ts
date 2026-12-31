import { describe, expect, it } from 'vitest';
import {
  formatDurationClock,
  formatLikeCount,
  selectAmbientAutoplayIds,
  splitGalleryByPlayableVideo,
} from './galleryPlayback.js';

describe('formatDurationClock', () => {
  it('formats durations as m:ss', () => {
    expect(formatDurationClock(0)).toBe('0:00');
    expect(formatDurationClock(14200)).toBe('0:14');
    expect(formatDurationClock(18900)).toBe('0:19');
    expect(formatDurationClock(65000)).toBe('1:05');
    expect(formatDurationClock(-5000)).toBe('0:00');
  });
});

describe('formatLikeCount', () => {
  it('formats like counts compactly in ID and EN', () => {
    expect(formatLikeCount(0, 'id')).toBe('0');
    expect(formatLikeCount(235, 'id')).toBe('235');
    expect(formatLikeCount(1000, 'id')).toBe('1 rb');
    expect(formatLikeCount(2500, 'id')).toBe('2,5 rb');
    expect(formatLikeCount(1200000, 'id')).toBe('1,2 jt');

    expect(formatLikeCount(0, 'en')).toBe('0');
    expect(formatLikeCount(235, 'en')).toBe('235');
    expect(formatLikeCount(1000, 'en')).toBe('1k');
    expect(formatLikeCount(2500, 'en')).toBe('2.5k');
    expect(formatLikeCount(1200000, 'en')).toBe('1.2M');
  });
});

describe('selectAmbientAutoplayIds', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  it('caps at maxCount (4 on desktop, 2 on mobile)', () => {
    const desktop = selectAmbientAutoplayIds({
      visiblePlayableIds: all,
      previousAmbientIds: [],
      hoveredId: null,
      maxCount: 4,
      randomFn: () => 0,
    });
    expect(desktop).toHaveLength(4);
    expect(new Set(desktop).size).toBe(4);

    const mobile = selectAmbientAutoplayIds({
      visiblePlayableIds: all,
      previousAmbientIds: [],
      hoveredId: null,
      maxCount: 2,
      randomFn: () => 0.5,
    });
    expect(mobile).toHaveLength(2);
    expect(new Set(mobile).size).toBe(2);
  });

  it('excludes hoveredId even if it was previously ambient', () => {
    const next = selectAmbientAutoplayIds({
      visiblePlayableIds: all,
      previousAmbientIds: ['a', 'b', 'c', 'd'],
      hoveredId: 'b',
      maxCount: 4,
      randomFn: () => 0,
    });
    expect(next).toHaveLength(4);
    expect(next).not.toContain('b');
    expect(next).toContain('a');
    expect(next).toContain('c');
    expect(next).toContain('d');
  });

  it('preserves still-visible previous IDs without flicker', () => {
    const next = selectAmbientAutoplayIds({
      visiblePlayableIds: ['c', 'd', 'e', 'f', 'g'],
      previousAmbientIds: ['a', 'b', 'c', 'd'],
      hoveredId: null,
      maxCount: 4,
      randomFn: () => 0.99,
    });
    expect(next.slice(0, 2)).toEqual(['c', 'd']);
    expect(next).toHaveLength(4);
    expect(next).not.toContain('a');
    expect(next).not.toContain('b');
  });

  it('returns empty array when maxCount is 0', () => {
    expect(
      selectAmbientAutoplayIds({
        visiblePlayableIds: all,
        previousAmbientIds: ['a', 'b'],
        hoveredId: null,
        maxCount: 0,
      }),
    ).toEqual([]);
  });

  it('deduplicates visible IDs and handles fewer visible items than maxCount', () => {
    const next = selectAmbientAutoplayIds({
      visiblePlayableIds: ['a', 'a', 'b'],
      previousAmbientIds: [],
      hoveredId: null,
      maxCount: 4,
    });
    expect(next).toHaveLength(2);
    expect(new Set(next)).toEqual(new Set(['a', 'b']));
  });
});

describe('splitGalleryByPlayableVideo', () => {
  it('separates playable video presets from static no-video local presets', () => {
    const items = [
      { id: 'v1', previewVideoUrl: 'https://cdn.example.com/1.mp4' },
      { id: 's1' },
      { id: 'v2', previewVideoBlob: new Blob(['x'], { type: 'video/mp4' }) },
      { id: 's2', previewVideoUrl: '' },
    ];
    const res = splitGalleryByPlayableVideo(items);
    expect(res.videoItems.map((i) => i.id)).toEqual(['v1', 'v2']);
    expect(res.recentNoVideoItems.map((i) => i.id)).toEqual(['s1', 's2']);
  });
});
