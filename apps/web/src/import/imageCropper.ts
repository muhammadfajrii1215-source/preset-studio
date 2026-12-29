import type { AmLayer, AmProject } from '@web-motion/am-core';

export interface CropTransform {
  /** Zoom multiplier >= 1.0 (1.0 = exact cover fit) */
  zoom: number;
  /** Normalized pan offset in [-1, 1] along X (0 = centered) */
  offsetX: number;
  /** Normalized pan offset in [-1, 1] along Y (0 = centered) */
  offsetY: number;
}

export const DEFAULT_CROP_TRANSFORM: CropTransform = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
};

export interface CropSourceRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  outWidth: number;
  outHeight: number;
}

/**
 * Computes the exact source crop rectangle (in source image pixels) and capped
 * output dimensions (maxShortSide <= 1080) so any image fits `targetAspect`
 * with zero stretching ("anti-gepeng") and minimal GPU texture overhead.
 */
export function computeCoverCropRect(
  srcW: number,
  srcH: number,
  targetAspect: number,
  crop: CropTransform = DEFAULT_CROP_TRANSFORM,
  maxShortSide = 1080,
): CropSourceRect {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const safeAspect = Number.isFinite(targetAspect) && targetAspect > 0 ? targetAspect : 1;
  const zoom = Math.max(1, Math.min(4, Number.isFinite(crop.zoom) ? crop.zoom : 1));
  const offX = Math.max(-1, Math.min(1, Number.isFinite(crop.offsetX) ? crop.offsetX : 0));
  const offY = Math.max(-1, Math.min(1, Number.isFinite(crop.offsetY) ? crop.offsetY : 0));

  const srcAspect = safeSrcW / safeSrcH;

  // Base cover crop box at zoom === 1
  let baseCropW = safeSrcW;
  let baseCropH = safeSrcH;
  if (srcAspect > safeAspect) {
    // Source is wider than target -> crop horizontally
    baseCropW = safeSrcH * safeAspect;
  } else {
    // Source is taller than target -> crop vertically
    baseCropH = safeSrcW / safeAspect;
  }

  const sw = baseCropW / zoom;
  const sh = baseCropH / zoom;

  const maxPanX = Math.max(0, (safeSrcW - sw) * 0.5);
  const maxPanY = Math.max(0, (safeSrcH - sh) * 0.5);

  const cx = safeSrcW * 0.5 - offX * maxPanX;
  const cy = safeSrcH * 0.5 - offY * maxPanY;

  const sx = Math.max(0, Math.min(safeSrcW - sw, cx - sw * 0.5));
  const sy = Math.max(0, Math.min(safeSrcH - sh, cy - sh * 0.5));

  // Output dimensions capped at maxShortSide (and never upscaling beyond source crop)
  let outW: number;
  let outH: number;
  if (safeAspect >= 1) {
    const targetH = Math.min(Math.round(sh), maxShortSide);
    outH = Math.max(2, targetH & ~1);
    outW = Math.max(2, Math.round(outH * safeAspect) & ~1);
  } else {
    const targetW = Math.min(Math.round(sw), maxShortSide);
    outW = Math.max(2, targetW & ~1);
    outH = Math.max(2, Math.round(outW / safeAspect) & ~1);
  }

  return { sx, sy, sw, sh, outWidth: outW, outHeight: outH };
}

function findFirstLayerForUri(layers: AmLayer[], uri: string): AmLayer | null {
  for (const layer of layers) {
    if (layer.fillImage === uri || (layer.tag === 'image' && layer.src === uri)) {
      return layer;
    }
    if (layer.nestedScene) {
      const found = findFirstLayerForUri(layer.nestedScene.layers, uri);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Detects the true target aspect ratio for a photo slot so a 9:16 photo placed
 * into a 1:1 preset (even when XML uses mediaFillMode="stretch" + non-uniform scale)
 * is auto-cropped to 1:1 and never looks squashed ("gepeng").
 */
export function detectSlotTargetAspect(
  uri: string,
  project: AmProject,
  originalImageDims?: { width: number; height: number } | null,
): number {
  if (
    originalImageDims &&
    originalImageDims.width > 0 &&
    originalImageDims.height > 0
  ) {
    return originalImageDims.width / originalImageDims.height;
  }

  const layer = findFirstLayerForUri(project.layers, uri);
  if (layer) {
    const sizeProp = layer.shapeProperties?.size;
    let baseW = 0;
    let baseH = 0;
    if (sizeProp && sizeProp.value && typeof sizeProp.value === 'object' && 'x' in sizeProp.value && 'y' in sizeProp.value) {
      baseW = Math.abs(Number((sizeProp.value as { x: number; y: number }).x) || 0);
      baseH = Math.abs(Number((sizeProp.value as { x: number; y: number }).y) || 0);
    }
    if (baseW > 0 && baseH > 0) {
      const scaleVal =
        layer.transform.scale.keyframes.length > 0
          ? layer.transform.scale.keyframes[0]!.value
          : layer.transform.scale.value;
      const sx = Math.abs(scaleVal?.x ?? 1) || 1;
      const sy = Math.abs(scaleVal?.y ?? 1) || 1;
      return (baseW * sx) / (baseH * sy);
    }
  }

  const sceneW = Math.max(1, project.scene.width || 1080);
  const sceneH = Math.max(1, project.scene.height || 1920);
  return sceneW / sceneH;
}

export function formatAspectRatioLabel(aspect: number): string {
  const candidates: Array<[number, string]> = [
    [1, '1:1'],
    [9 / 16, '9:16'],
    [16 / 9, '16:9'],
    [4 / 5, '4:5'],
    [3 / 4, '3:4'],
    [4 / 3, '4:3'],
    [2 / 3, '2:3'],
  ];
  for (const [val, label] of candidates) {
    if (Math.abs(aspect - val) < 0.04) return label;
  }
  return `${aspect.toFixed(2)}:1`;
}

export async function measureImageBlobDimensions(
  blob: Blob,
): Promise<{ width: number; height: number } | null> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob);
      const dims = { width: bmp.width, height: bmp.height };
      bmp.close();
      return dims;
    }
  } catch {
    // Fallback below
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Renders a cropped + resolution-capped Blob ready for WebGL texture upload.
 */
export async function renderCroppedImageBlob(
  sourceBlob: Blob,
  targetAspect: number,
  crop: CropTransform = DEFAULT_CROP_TRANSFORM,
  maxShortSide = 1080,
): Promise<{ blob: Blob; width: number; height: number }> {
  const bmp = await createImageBitmap(sourceBlob);
  try {
    const rect = computeCoverCropRect(bmp.width, bmp.height, targetAspect, crop, maxShortSide);
    const canvas = document.createElement('canvas');
    canvas.width = rect.outWidth;
    canvas.height = rect.outHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context tidak tersedia.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      bmp,
      rect.sx,
      rect.sy,
      rect.sw,
      rect.sh,
      0,
      0,
      rect.outWidth,
      rect.outHeight,
    );

    const outType = sourceBlob.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Gagal membuat gambar hasil crop.'))),
        outType,
        0.92,
      );
    });
    return { blob, width: rect.outWidth, height: rect.outHeight };
  } finally {
    bmp.close();
  }
}
