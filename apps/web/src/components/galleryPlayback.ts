export interface SelectAmbientAutoplayOptions {
  visiblePlayableIds: string[];
  previousAmbientIds: string[];
  hoveredId: string | null;
  maxCount: number;
  randomFn?: () => number;
}

/**
 * Formats a duration in milliseconds as `m:ss` (e.g., 14200 -> "0:14", 65000 -> "1:05").
 */
export function formatDurationClock(ms: number): string {
  const totalSeconds = Math.round(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats a like count compactly (`0`, `235`, `1,5 rb` / `1.5k`, `2 rb` / `2k`, `1,2 jt` / `1.2M`).
 */
export function formatLikeCount(count: number, lang: 'id' | 'en' = 'id'): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  if (n < 1000) return String(n);
  if (n < 1_000_000) {
    const val = (n / 1000).toFixed(1).replace(/\.0$/, '');
    return lang === 'id' ? `${val.replace('.', ',')} rb` : `${val}k`;
  }
  const val = (n / 1_000_000).toFixed(1).replace(/\.0$/, '');
  return lang === 'id' ? `${val.replace('.', ',')} jt` : `${val}M`;
}

/**
 * Selects up to `maxCount` unique visible playable card IDs outside `hoveredId`.
 * Preserves still-visible IDs from `previousAmbientIds` first to avoid flicker on small scroll nudges,
 * then fills remaining slots randomly via a partial Fisher-Yates shuffle.
 */
export function selectAmbientAutoplayIds({
  visiblePlayableIds,
  previousAmbientIds,
  hoveredId,
  maxCount,
  randomFn = Math.random,
}: SelectAmbientAutoplayOptions): string[] {
  if (maxCount <= 0) return [];

  const eligibleSet = new Set<string>();
  const eligible: string[] = [];
  for (const id of visiblePlayableIds) {
    if (id === hoveredId || eligibleSet.has(id)) continue;
    eligibleSet.add(id);
    eligible.push(id);
  }

  if (eligible.length === 0) return [];

  const kept: string[] = [];
  const keptSet = new Set<string>();
  for (const id of previousAmbientIds) {
    if (kept.length >= maxCount) break;
    if (eligibleSet.has(id) && !keptSet.has(id)) {
      kept.push(id);
      keptSet.add(id);
    }
  }

  const remainingNeeded = maxCount - kept.length;
  if (remainingNeeded <= 0) return kept;

  const pool = eligible.filter((id) => !keptSet.has(id));
  const pickCount = Math.min(remainingNeeded, pool.length);

  for (let i = 0; i < pickCount; i += 1) {
    const raw = randomFn();
    const clamped = Math.min(Math.max(raw, 0), 0.999999999999);
    const swapIdx = i + Math.floor(clamped * (pool.length - i));
    const tmp = pool[i]!;
    pool[i] = pool[swapIdx]!;
    pool[swapIdx] = tmp;
    kept.push(pool[i]!);
  }

  return kept;
}

/**
 * Splits gallery items so the main video gallery contains 100% playable MP4 presets
 * while static local auto-saved presets stay in a separate compact "Baru Dibuka" strip.
 */
export function splitGalleryByPlayableVideo<
  T extends { previewVideoUrl?: string; previewVideoBlob?: Blob },
>(items: T[]): { videoItems: T[]; recentNoVideoItems: T[] } {
  const videoItems: T[] = [];
  const recentNoVideoItems: T[] = [];
  for (const item of items) {
    if (item.previewVideoUrl || item.previewVideoBlob) {
      videoItems.push(item);
    } else {
      recentNoVideoItems.push(item);
    }
  }
  return { videoItems, recentNoVideoItems };
}
