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

function makeProject(layers: AmLayer[], totalTime = 10000): AmProject {
  return {
    scene: {
      title: 'Test Preset',
      width: 1080,
      height: 1920,
      fps: 60,
      fphs: 6000,
      totalTime,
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
  it('flags placeholder text including no-space UrPict and Indonesian instructions while leaving lyrics alone', () => {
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
        text: { content: '#kalau bulan bisa ngomong..', fontSize: 40, font: 'Roboto', wrapWidth: 500, align: 'center' },
      }),
      makeLayer({
        id: 't5',
        tag: 'text',
        label: 'Teks 5',
        text: { content: "'UrPict 9:16`", fontSize: 24, font: 'Roboto', wrapWidth: 400, align: 'center' },
      }),
    ]);

    const res = detectTextAndOverlaySlots(project);
    expect(res.flaggedSlots.map((s) => s.pathKey)).toEqual(['t1', 't2', 't5', 't3']);
    expect(res.flaggedSlots[0]?.category).toBe('instruction');
    expect(res.flaggedSlots[1]?.category).toBe('instruction');
    expect(res.flaggedSlots[2]?.category).toBe('instruction');
    expect(res.flaggedSlots[3]?.category).toBe('watermark');
    expect(res.designTextSlots.map((s) => s.pathKey)).toEqual(['t4']);
  });

  it('never flags beat-cut user photo slots named WM FENXDZ, flags persistent full-duration ini wm overlay once', () => {
    const project = makeProject(
      [
        makeLayer({
          id: 'p1',
          tag: 'shape',
          label: 'WM FENXDZ [8139815].png',
          fillImage: 'amproj:WM FENXDZ [8139815].png',
          startTime: 0,
          endTime: 1000,
        }),
        makeLayer({
          id: 'p2',
          tag: 'shape',
          label: 'WM FENXDZ [8139815].png',
          fillImage: 'amproj:WM FENXDZ [8139815].png',
          startTime: 1000,
          endTime: 2000,
        }),
        makeLayer({
          id: 'p3',
          tag: 'shape',
          label: 'WM FENXDZ [8139815].png',
          fillImage: 'amproj:WM FENXDZ [8139815].png',
          startTime: 2000,
          endTime: 3000,
        }),
        makeLayer({
          id: 'wm1',
          tag: 'shape',
          label: 'ini wm fenxdz',
          fillImage: 'amproj:IMG-WA0076.jpg',
          startTime: 0,
          endTime: 16000,
        }),
      ],
      16000,
    );

    const res = detectTextAndOverlaySlots(project, [], {
      photoSlotUris: new Set(['amproj:WM FENXDZ [8139815].png']),
    });
    expect(res.flaggedSlots.map((s) => s.pathKey)).toEqual(['wm1']);
    expect(res.flaggedSlots[0]?.category).toBe('overlay_watermark');
    expect(res.flaggedGroups).toHaveLength(1);
  });

  it('groups duplicate text layers and patches nested scenes immutably', () => {
    const nested = makeProject([
      makeLayer({
        id: 'nt1',
        tag: 'text',
        label: 'Credit',
        text: { content: 'kannxue', fontSize: 24, font: 'Roboto', wrapWidth: 400, align: 'center' },
      }),
    ]);

    const dupLayers: AmLayer[] = Array.from({ length: 10 }, (_, idx) =>
      makeLayer({
        id: `dup-${idx}`,
        tag: 'text',
        label: `Kyyzz ${idx}`,
        text: { content: 'Kyyzz', fontSize: 24, font: 'Roboto', wrapWidth: 400, align: 'center' },
      }),
    );

    const project = makeProject([
      makeLayer({ id: 'emb1', tag: 'embedScene', label: 'Group 1', nestedScene: nested }),
      ...dupLayers,
    ]);

    const customTerms = parseCustomBannedTerms('kannxue, diksz');
    const res = detectTextAndOverlaySlots(project, customTerms);
    expect(res.flaggedSlots.map((s) => s.pathKey)).toEqual(['emb1/nt1']);
    expect(res.designTextGroups).toHaveLength(1);
    expect(res.designTextGroups[0]?.layerCount).toBe(10);
    expect(res.designTextGroups[0]?.pathKeys).toHaveLength(10);

    const patched = applyLayerPatchesToProject(project, {
      'emb1/nt1': { hidden: true, textContent: 'Aji Studio' },
    });
    expect(patched.layers[0]?.nestedScene?.layers[0]?.hidden).toBe(true);
    expect(patched.layers[0]?.nestedScene?.layers[0]?.text?.content).toBe('Aji Studio');
    expect(project.layers[0]?.nestedScene?.layers[0]?.hidden).toBeUndefined();
  });
});
