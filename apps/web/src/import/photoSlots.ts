/**
 * Detects replaceable photo slots vs. bundled video/audio media from an AmProject.
 */
import type { AmLayer, AmMediaItem, AmProject } from '@web-motion/am-core';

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

function extractFileNameFromUri(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z0-9+.-]+:/i, '');
  const parts = withoutScheme.split('/').filter(Boolean);
  return parts[parts.length - 1] || uri;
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

export function detectProjectMediaSlots(project: AmProject): ProjectMediaSlotsSummary {
  const mediaMeta = new Map<string, AmMediaItem>();
  const usageMap = new Map<
    string,
    { kind: 'image' | 'video' | 'audio'; count: number; firstStartTimeMs: number }
  >();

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
    startTimeMs: number,
  ) => {
    if (!uri) return;
    const kind = inferMediaKind(uri, mediaMeta.get(uri), hint);
    const existing = usageMap.get(uri);
    if (existing) {
      existing.count += 1;
      if (startTimeMs < existing.firstStartTimeMs) {
        existing.firstStartTimeMs = startTimeMs;
      }
    } else {
      usageMap.set(uri, { kind, count: 1, firstStartTimeMs: startTimeMs });
    }
  };

  const walkProject = (proj: AmProject, timeOffsetMs: number) => {
    registerMediaList(proj.media);
    const walkLayers = (layers: AmLayer[]) => {
      for (const layer of layers) {
        const absStart = timeOffsetMs + (layer.startTime ?? 0);
        if (layer.fillImage) {
          recordUsage(layer.fillImage, 'image', absStart);
        }
        if (layer.fillVideo) {
          recordUsage(layer.fillVideo, 'video', absStart);
        }
        if (layer.src) {
          const hint =
            layer.tag === 'audio' ? 'audio' : layer.tag === 'video' ? 'video' : 'image';
          recordUsage(layer.src, hint, absStart);
        }
        if (layer.nestedScene) {
          walkProject(layer.nestedScene, absStart);
        }
      }
    };
    walkLayers(proj.layers);
  };

  walkProject(project, 0);

  // Also include declared <media> items that weren't directly seen on a layer
  for (const [uri, meta] of mediaMeta.entries()) {
    if (!usageMap.has(uri)) {
      const kind = inferMediaKind(uri, meta, 'image');
      usageMap.set(uri, { kind, count: 0, firstStartTimeMs: Number.MAX_SAFE_INTEGER });
    }
  }

  const rawPhotos: Array<{
    uri: string;
    fileName: string;
    usageCount: number;
    firstStartTimeMs: number;
    width?: number;
    height?: number;
  }> = [];
  const bundledMedia: DetectedBundledMedia[] = [];

  for (const [uri, info] of usageMap.entries()) {
    const meta = mediaMeta.get(uri);
    const fileName = extractFileNameFromUri(uri);
    if (info.kind === 'image') {
      rawPhotos.push({
        uri,
        fileName,
        usageCount: info.count,
        firstStartTimeMs: info.firstStartTimeMs,
        width: meta?.width,
        height: meta?.height,
      });
    } else {
      bundledMedia.push({
        uri,
        kind: info.kind,
        fileName,
        usageCount: info.count,
      });
    }
  }

  rawPhotos.sort((a, b) => {
    if (a.firstStartTimeMs !== b.firstStartTimeMs) return a.firstStartTimeMs - b.firstStartTimeMs;
    return a.uri.localeCompare(b.uri);
  });

  const photoSlots: DetectedPhotoSlot[] = rawPhotos.map((p, idx) => ({
    index: idx + 1,
    uri: p.uri,
    label: `Foto ${idx + 1}`,
    fileName: p.fileName,
    usageCount: p.usageCount,
    firstStartTimeMs: Number.isFinite(p.firstStartTimeMs) ? p.firstStartTimeMs : 0,
    width: p.width,
    height: p.height,
  }));

  bundledMedia.sort((a, b) => (a.kind === b.kind ? a.fileName.localeCompare(b.fileName) : a.kind === 'audio' ? -1 : 1));

  return { photoSlots, bundledMedia };
}
