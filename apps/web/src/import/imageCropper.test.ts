import { describe, expect, it } from 'vitest';
import type { AmKeyable, AmLayer, AmProject } from '@web-motion/am-core';
import {
  computeCoverCropRect,
  detectSlotTargetAspect,
  formatAspectRatioLabel,
} from './imageCropper.js';

function keyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function makeProjectWithStretched1x1Slot(): AmProject {
  const layer: AmLayer = {
    id: 's1',
    tag: 'shape',
    fillType: 'media',
    fillImage: 'amproj:929695..jpg',
    mediaFillMode: 'stretch',
    startTime: 0,
    endTime: 5000,
    transform: {
      location: keyable({ x: 0, y: 0, z: 0 }),
      scale: {
        value: { x: 1, y: 0.5625 },
        keyframes: [{ t: 0.4, value: { x: 1, y: 0.5625 } }],
        keyed: true,
      },
      rotation: keyable(0),
      opacity: keyable(1),
      pivot: keyable({ x: 0, y: 0 }),
      skew: keyable({ x: 0, y: 0 }),
      size: keyable(100),
      orientation: keyable(0),
    },
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {
      size: { name: 'size', type: 'vec2', rawType: 'vec2', value: { x: 540, y: 960 }, keyframes: [], keyed: false },
    },
  };

  return {
    scene: {
      title: 'Project chisato || 1:1 || #5',
      width: 1080,
      height: 1080,
      fps: 60,
      fphs: 6000,
      totalTime: 14265,
      bgcolor: '#ff000000',
      bgcolorRgba: { r: 0, g: 0, b: 0, a: 1 },
      amver: 106,
      ffver: 106,
    },
    media: [],
    bookmarks: [],
    layers: [layer],
  };
}

describe('imageCropper', () => {
  it('detects 1:1 target aspect even when XML uses 540x960 shape with scaleY=0.5625 stretch', () => {
    const project = makeProjectWithStretched1x1Slot();
    const aspect = detectSlotTargetAspect('amproj:929695..jpg', project, null);
    expect(aspect).toBeCloseTo(1.0, 3);
    expect(formatAspectRatioLabel(aspect)).toBe('1:1');
  });

  it('auto center-crops a 9:16 phone photo (1080x1920) cleanly into a 1:1 square without stretching', () => {
    const rect = computeCoverCropRect(1080, 1920, 1.0, { zoom: 1, offsetX: 0, offsetY: 0 }, 1080);
    expect(rect.sw).toBeCloseTo(1080, 1);
    expect(rect.sh).toBeCloseTo(1080, 1);
    expect(rect.sx).toBeCloseTo(0, 1);
    expect(rect.sy).toBeCloseTo(420, 1);
    expect(rect.outWidth).toBe(1080);
    expect(rect.outHeight).toBe(1080);
  });

  it('caps massive 12MP phone photos (3000x4000) to 1080px short side for fast WebGL upload', () => {
    const rect = computeCoverCropRect(3000, 4000, 9 / 16, { zoom: 1, offsetX: 0, offsetY: 0 }, 1080);
    expect(rect.outWidth).toBe(1080);
    expect(rect.outHeight).toBe(1920);
  });
});
