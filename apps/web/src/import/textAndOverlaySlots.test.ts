import { describe, expect, it } from 'vitest';
import type { AmKeyable, AmLayer, AmProject } from '@web-motion/am-core';
import {
  applyLayerPatchesToProject,
  detectTextAndOverlaySlots,
  parseCustomBannedTerms,
} from './textAndOverlaySlots.js';

function keyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function makeLayer(partial: Partial<AmLayer> & { id: string; tag: AmLayer['tag'] }): AmLayer {
  return {
    startTime: 0,
    endTime: 5000,
    transform: {
      location: keyable({ x: 0, y: 0, z: 0 }),
      scale: keyable({ x: 1, y: 1 }),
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
    shapeProperties: {},
    ...partial,
  };
}

function makeProject(layers: AmLayer[]): AmProject {
  return {
    scene: {
      title: 'Test Preset',
      width: 1080,
      height: 1920,
      fps: 60,
      fphs: 6000,
      totalTime: 10000,
      bgcolor: '#ff000000',
      bgcolorRgba: { r: 0, g: 0, b: 0, a: 1 },
      amver: 106,
      ffver: 106,
    },
    media: [],
    bookmarks: [],
    layers,
  };
}

describe('detectTextAndOverlaySlots', () => {
  it('flags placeholder instruction text like "9:16 ur picture\\nkannxue" and Indonesian instructions', () => {
    const project = makeProject([
      makeLayer({
        id: 't1',
        tag: 'text',
        label: 'Teks 1',
        text: { content: '9:16 ur picture\nkannxue', fontSize: 32, font: 'Roboto', wrapWidth: 500, align: 'center' },
      }),
      makeLayer({
        id: 't2',
        tag: 'text',
        label: 'Info',
        text: { content: 'ganti foto kamu disini', fontSize: 24, font: 'Roboto', wrapWidth: 500, align: 'center' },
      }),
      makeLayer({
        id: 't3',
        tag: 'text',
        label: 'Watermark',
        text: { content: 'preset by @surxzpreset', fontSize: 20, font: 'Roboto', wrapWidth: 500, align: 'center' },
      }),
      makeLayer({
        id: 't4',
        tag: 'text',
        label: 'Lirik',
        text: { content: 'Malam yang tenang', fontSize: 40, font: 'Roboto', wrapWidth: 500, align: 'center' },
      }),
    ]);

    const res = detectTextAndOverlaySlots(project);
    expect(res.flaggedSlots.map((s) => s.pathKey)).toEqual(['t1', 't2', 't3']);
    expect(res.flaggedSlots[0]?.category).toBe('instruction');
    expect(res.flaggedSlots[1]?.category).toBe('instruction');
    expect(res.flaggedSlots[2]?.category).toBe('watermark');
    expect(res.designTextSlots.map((s) => s.pathKey)).toEqual(['t4']);
  });

  it('supports custom banned terms and nested embedScene layers plus overlay PNG watermarks', () => {
    const nested = makeProject([
      makeLayer({
        id: 'nt1',
        tag: 'text',
        label: 'Credit',
        text: { content: 'kannxue', fontSize: 24, font: 'Roboto', wrapWidth: 400, align: 'center' },
      }),
    ]);

    const project = makeProject([
      makeLayer({
        id: 'emb1',
        tag: 'embedScene',
        label: 'Group 1',
        nestedScene: nested,
      }),
      makeLayer({
        id: 'img1',
        tag: 'shape',
        label: 'WM Logo PNG',
        fillImage: 'am:wm_logo.png',
      }),
    ]);

    const customTerms = parseCustomBannedTerms('kannxue, diksz');
    const res = detectTextAndOverlaySlots(project, customTerms);
    expect(res.flaggedSlots.length).toBe(2);
    expect(res.flaggedSlots.some((s) => s.pathKey === 'emb1/nt1' && s.category === 'instruction')).toBe(true);
    expect(res.flaggedSlots.some((s) => s.pathKey === 'img1' && s.category === 'overlay_watermark')).toBe(true);

    // Patch nested text layer & overlay hidden state immutably
    const patched = applyLayerPatchesToProject(project, {
      'emb1/nt1': { hidden: true, textContent: 'Aji Studio' },
      img1: { hidden: true },
    });
    expect(patched.layers[0]?.nestedScene?.layers[0]?.hidden).toBe(true);
    expect(patched.layers[0]?.nestedScene?.layers[0]?.text?.content).toBe('Aji Studio');
    expect(patched.layers[1]?.hidden).toBe(true);
    // Original remains unchanged
    expect(project.layers[1]?.hidden).toBeUndefined();
  });
});
