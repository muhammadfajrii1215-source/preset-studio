/**
 * Detects replaceable photo slots vs. bundled video/audio media from an AmProject,
 * filtering out broken refs, tiny utility textures, stretched effect shapes, and
 * persistent full-duration creator watermark overlays.
 */
import type { AmLayer, AmMediaItem, AmProject } from '@web-motion/am-core';

export interface LinkedMediaLike {
  uri: string;
  blob: Blob;
  mimeType?: string;
}

export interface DetectedPhotoSlot {
  index: number;
  uri: string;
  label: string;
  fileName: string;
  usageCount: number;
  firstStartTimeMs: number;
  width?: number;
  height?: number;
}

export interface DetectedBundledMedia {
  uri: string;
  kind: 'video' | 'audio';
  fileName: string;
  usageCount: number;
}

export interface ProjectMediaSlotsSummary {
  photoSlots: DetectedPhotoSlot[];
  bundledMedia: DetectedBundledMedia[];
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif|heic|svg)(?:$|[?#])/i;
const VIDEO_EXT_RE = /\.(?:mp4|m4v|mov|webm|mkv|3gp|ogv|mpe?g)(?:$|[?#])/i;
const AUDIO_EXT_RE = /\.(?:aac|mp3|wav|ogg|m4a|flac|opus|weba)(?:$|[?#])/i;
const INVALID_FILENAME_RE = /^[.\s]+$/;
const GENERIC_SHAPE_LABEL_RE = /^(?:$|persegi\s*panjang|rectangle|rect|square|kotak)(?:\s*\d+)?$/i;
const EXPLICIT_WM_OVERLAY_LABEL_RE = /\b(?:ini\s+wm|watermark|water\s*mark|tanda\s*air|logo\s*wm)\b/i;
const LEADING_WM_LABEL_RE = /^wm\b/i;

function extractFileNameFromUri(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z0-9+.-]+:/i, '');
  const parts = withoutScheme.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function inferMediaKind(
  uri: string,
  meta: AmMediaItem | undefined,
  usageHint: 'image' | 'video' | 'audio',
): 'image' | 'video' | 'audio' {
  const mime = (meta?.type ?? '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (uri.includes('/images/')) return 'image';
  if (uri.includes('/video/')) return 'video';
  if (uri.includes('/audio/')) return 'audio';
  if (IMAGE_EXT_RE.test(uri)) return 'image';
  if (VIDEO_EXT_RE.test(uri)) return 'video';
  if (AUDIO_EXT_RE.test(uri)) return 'audio';
  return usageHint;
}

function getInitialScaleMagnitude(layer: AmLayer): { sx: number; sy: number } {
  const scaleProp = layer.transform?.scale;
  const val = scaleProp?.value ?? scaleProp?.keyframes?.[0]?.value;
  if (!val || typeof val !== 'object') return { sx: 1, sy: 1 };
  return {
    sx: Math.abs(Number(val.x ?? 1)),
    sy: Math.abs(Number(val.y ?? 1)),
  };
}

function isStretchedEffectShapeLayer(layer: AmLayer): boolean {
  if (layer.tag !== 'shape') return false;
  const label = (layer.label ?? '').trim();
  if (!GENERIC_SHAPE_LABEL_RE.test(label)) return false;
  const { sx, sy } = getInitialScaleMagnitude(layer);
  return sx >= 4.5 || sy >= 4.5;
}

export function isStaticOverlayWatermarkLabel(label: string, blobSizeBytes?: number): boolean {
  const trimmed = label.trim();
  if (!trimmed) return false;
  if (EXPLICIT_WM_OVERLAY_LABEL_RE.test(trimmed)) return true;
  if (LEADING_WM_LABEL_RE.test(trimmed) && blobSizeBytes !== undefined && blobSizeBytes < 250_000) {
    return true;
  }
  return false;
}

export interface UriUsageStats {
  kind: 'image' | 'video' | 'audio';
  count: number;
  visibleCount: number;
  firstStartTimeMs: number;
  maxDurationMs: number;
  labels: string[];
  allStretchedEffectShapes: boolean;
}

export function collectProjectUriUsage(project: AmProject): {
  mediaMeta: Map<string, AmMediaItem>;
  usageMap: Map<string, UriUsageStats>;
} {
  const mediaMeta = new Map<string, AmMediaItem>();
  const usageMap = new Map<string, UriUsageStats>();

  const registerMediaList = (items: AmMediaItem[]) => {
    for (const item of items) {
      if (item.uri && !mediaMeta.has(item.uri)) {
        mediaMeta.set(item.uri, item);
      }
    }
  };

  const recordUsage = (
    uri: string | undefined,
    hint: 'image' | 'video' | 'audio',
    layer: AmLayer,
    absStart: number,
  ) => {
    if (!uri) return;
    const kind = inferMediaKind(uri, mediaMeta.get(uri), hint);
    const dur = Math.max(0, (layer.endTime ?? 0) - (layer.startTime ?? 0));
    const isVisible = !layer.hidden;
    const label = (layer.label ?? '').trim();
    const isStretched = isStretchedEffectShapeLayer(layer);
    const existing = usageMap.get(uri);
    if (existing) {
      existing.count += 1;
      if (isVisible) existing.visibleCount += 1;
      if (absStart < existing.firstStartTimeMs) {
        existing.firstStartTimeMs = absStart;
      }
      if (dur > existing.maxDurationMs) {
        existing.maxDurationMs = dur;
      }
      if (label) existing.labels.push(label);
      existing.allStretchedEffectShapes = existing.allStretchedEffectShapes && isStretched;
    } else {
      usageMap.set(uri, {
        kind,
        count: 1,
        visibleCount: isVisible ? 1 : 0,
        firstStartTimeMs: absStart,
        maxDurationMs: dur,
        labels: label ? [label] : [],
        allStretchedEffectShapes: isStretched,
      });
    }
  };

  const walkProject = (proj: AmProject, timeOffsetMs: number) => {
    registerMediaList(proj.media);
    for (const layer of proj.layers) {
      const absStart = timeOffsetMs + (layer.startTime ?? 0);
      if (layer.fillImage) {
        recordUsage(layer.fillImage, 'image', layer, absStart);
      }
      if (layer.fillVideo) {
        recordUsage(layer.fillVideo, 'video', layer, absStart);
      }
      if (layer.src) {
        const hint =
          layer.tag === 'audio' ? 'audio' : layer.tag === 'video' ? 'video' : 'image';
        recordUsage(layer.src, hint, layer, absStart);
      }
      if (layer.nestedScene) {
        walkProject(layer.nestedScene, absStart);
      }
    }
  };

  walkProject(project, 0);
  return { mediaMeta, usageMap };
}

export function isPersistentWatermarkOverlayStats(
  stats: UriUsageStats,
  totalTimeMs: number,
  blobSizeBytes?: number,
): boolean {
  if (stats.kind !== 'image') return false;
  if (stats.count > 2) return false;
  const thresholdMs = Math.max(1000, totalTimeMs * 0.8);
  if (stats.maxDurationMs < thresholdMs) return false;
  return stats.labels.some((lbl) => isStaticOverlayWatermarkLabel(lbl, blobSizeBytes));
}

export function detectProjectMediaSlots(
  project: AmProject,
  linkedMedia?: ReadonlyArray<LinkedMediaLike>,
): ProjectMediaSlotsSummary {
  const { mediaMeta, usageMap } = collectProjectUriUsage(project);
  const hasPackagedMedia = Boolean(linkedMedia && linkedMedia.length > 0);
  const linkedByUri = new Map<string, LinkedMediaLike>();
  if (linkedMedia) {
    for (const item of linkedMedia) {
      if (item.uri) linkedByUri.set(item.uri, item);
    }
  }

  const totalTimeMs = Math.max(1, project.scene.totalTime || 0);

  interface RawImageCandidate {
    uri: string;
    fileName: string;
    stats: UriUsageStats;
    meta?: AmMediaItem;
    blobSize?: number;
  }

  let rawPhotos: RawImageCandidate[] = [];
  const bundledMedia: DetectedBundledMedia[] = [];

  for (const [uri, stats] of usageMap.entries()) {
    const meta = mediaMeta.get(uri);
    const fileName = extractFileNameFromUri(uri);
    if (stats.kind === 'image') {
      // Rule A: drop unused, fully hidden, invalid dot filenames, or missing refs in packaged projects
      if (stats.count === 0 || stats.visibleCount === 0) continue;
      if (!fileName || INVALID_FILENAME_RE.test(fileName)) continue;
      const linked = linkedByUri.get(uri);
      if (hasPackagedMedia && !linked) continue;
      rawPhotos.push({
        uri,
        fileName,
        stats,
        meta,
        blobSize: linked?.blob?.size,
      });
    } else {
      bundledMedia.push({
        uri,
        kind: stats.kind,
        fileName: fileName || uri,
        usageCount: stats.count,
      });
    }
  }

  // Rule B: drop tiny utility textures (< 12 KB) when real photo assets (>= 20 KB) exist
  if (hasPackagedMedia && rawPhotos.some((p) => (p.blobSize ?? 0) >= 20_000)) {
    rawPhotos = rawPhotos.filter((p) => (p.blobSize ?? 0) >= 12_000);
  }

  // Rule C: drop persistent full-duration creator watermark overlays when >= 2 other images exist
  const nonWmPhotos = rawPhotos.filter(
    (p) => !isPersistentWatermarkOverlayStats(p.stats, totalTimeMs, p.blobSize),
  );
  if (nonWmPhotos.length >= 2) {
    rawPhotos = nonWmPhotos;
  }

  // Rule D: drop stretched adjustment/effect shapes when >= 2 normal photo candidates exist
  const nonStretchedPhotos = rawPhotos.filter((p) => !p.stats.allStretchedEffectShapes);
  if (nonStretchedPhotos.length >= 2) {
    rawPhotos = nonStretchedPhotos;
  }

  rawPhotos.sort((a, b) => {
    if (a.stats.firstStartTimeMs !== b.stats.firstStartTimeMs) {
      return a.stats.firstStartTimeMs - b.stats.firstStartTimeMs;
    }
    return a.uri.localeCompare(b.uri);
  });

  const photoSlots: DetectedPhotoSlot[] = rawPhotos.map((p, idx) => ({
    index: idx + 1,
    uri: p.uri,
    label: `Foto ${idx + 1}`,
    fileName: p.fileName,
    usageCount: p.stats.count,
    firstStartTimeMs: Number.isFinite(p.stats.firstStartTimeMs) ? p.stats.firstStartTimeMs : 0,
    width: p.meta?.width,
    height: p.meta?.height,
  }));

  bundledMedia.sort((a, b) =>
    a.kind === b.kind ? a.fileName.localeCompare(b.fileName) : a.kind === 'audio' ? -1 : 1,
  );

  return { photoSlots, bundledMedia };
}

/**
 * Returns true if the preset contains at least one bundled audio or video track
 * (and is linked when `linkedUris` is provided). Used to keep silent presets out of the gallery.
 */
export function projectHasBundledAudio(
  summary: ProjectMediaSlotsSummary,
  linkedUris?: ReadonlySet<string>,
): boolean {
  return summary.bundledMedia.some((m) => {
    if (m.kind !== 'audio' && m.kind !== 'video') return false;
    if (linkedUris && !linkedUris.has(m.uri)) return false;
    return true;
  });
}
