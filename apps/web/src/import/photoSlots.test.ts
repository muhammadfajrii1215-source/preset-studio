import { describe, expect, it } from 'vitest';
import { parseProject } from '@web-motion/am-core';
import { detectProjectMediaSlots, projectHasBundledAudio } from './photoSlots.js';

function fakeBlob(byteSize: number, type = 'image/jpeg'): Blob {
  return new Blob([new Uint8Array(byteSize)], { type });
}

describe('detectProjectMediaSlots', () => {
  it('separates replaceable photo slots from bundled video/audio and counts layer usages including nested scenes', () => {
    const xml = `
      <scene title="Test Preset" width="1080" height="1920" fps="60" totalTime="10000">
        <media uri="amproj:music.aac" type="audio/aac-adts" />
        <media uri="amproj:overlay.mp4" type="video/mp4" />
        <media uri="amproj:foto1.png" type="image/png" width="1080" height="1920" />
        <media uri="content://media/external/images/media/929698" type="image/jpeg" />
        <audio id="1" startTime="0" endTime="10000" src="amproj:music.aac" />
        <shape id="2" startTime="2000" endTime="5000" fillType="media" fillImage="content://media/external/images/media/929698" />
        <shape id="3" startTime="0" endTime="2000" fillType="media" fillImage="amproj:foto1.png" />
        <shape id="4" startTime="5000" endTime="8000" fillType="media" fillImage="content://media/external/images/media/929698" />
        <embedScene id="5" startTime="0" endTime="10000">
          <scene width="1080" height="1920" fps="60" totalTime="10000">
            <shape id="6" startTime="0" endTime="10000" fillType="media" fillVideo="amproj:overlay.mp4" />
          </scene>
        </embedScene>
      </scene>
    `;

    const project = parseProject(xml);
    const summary = detectProjectMediaSlots(project);

    expect(summary.photoSlots).toHaveLength(2);
    expect(summary.photoSlots[0]?.label).toBe('Foto 1');
    expect(summary.photoSlots[0]?.uri).toBe('amproj:foto1.png');
    expect(summary.photoSlots[0]?.usageCount).toBe(1);

    expect(summary.photoSlots[1]?.label).toBe('Foto 2');
    expect(summary.photoSlots[1]?.uri).toBe('content://media/external/images/media/929698');
    expect(summary.photoSlots[1]?.usageCount).toBe(2);

    expect(summary.bundledMedia).toHaveLength(2);
    expect(summary.bundledMedia.map((m) => m.kind)).toEqual(['audio', 'video']);
    expect(projectHasBundledAudio(summary)).toBe(true);
  });

  it('filters missing refs, dot filenames, tiny utility textures, stretched effect shapes, and full-duration wm overlays while keeping beat-cut WM-named photos', () => {
    const xml = `
      <scene title="Real Preset" width="720" height="1280" fps="60" totalTime="16000">
        <media uri="amproj:WM FENXDZ [1].png" type="image/png" width="720" height="1280" />
        <media uri="amproj:WM FENXDZ [2].png" type="image/png" width="720" height="1280" />
        <media uri="amproj:WM FENXDZ [3].png" type="image/png" width="720" height="1280" />
        <media uri="amproj:IMG-WA0076.jpg" type="image/png" width="720" height="1280" />
        <media uri="amproj:tiny.jpg" type="image/jpeg" />
        <media uri="amproj:missing_ref.png" type="image/png" />
        <media uri="amproj:." type="image/jpeg" />
        <media uri="amproj:fx_overlay.png" type="image/png" />

        <shape id="p1" label="WM FENXDZ [1].png" startTime="0" endTime="2000" fillType="media" fillImage="amproj:WM FENXDZ [1].png" />
        <shape id="p2" label="WM FENXDZ [2].png" startTime="2000" endTime="4000" fillType="media" fillImage="amproj:WM FENXDZ [2].png" />
        <shape id="p2b" label="WM FENXDZ [2].png" startTime="4000" endTime="5000" fillType="media" fillImage="amproj:WM FENXDZ [2].png" />
        <shape id="p2c" label="WM FENXDZ [2].png" startTime="5000" endTime="6000" fillType="media" fillImage="amproj:WM FENXDZ [2].png" />
        <shape id="p3" label="WM FENXDZ [3].png" startTime="6000" endTime="9000" fillType="media" fillImage="amproj:WM FENXDZ [3].png" />

        <shape id="wm" label="ini wm fenxdz" startTime="0" endTime="16000" fillType="media" fillImage="amproj:IMG-WA0076.jpg" />
        <shape id="tiny" label="" startTime="0" endTime="1000" fillType="media" fillImage="amproj:tiny.jpg" />
        <shape id="miss" label="" startTime="0" endTime="1000" fillType="media" fillImage="amproj:missing_ref.png" />
        <shape id="dot" label="" startTime="0" endTime="1000" fillType="media" fillImage="amproj:." />
        <shape id="fx" label="Persegi panjang 2" startTime="0" endTime="2000" fillType="media" fillImage="amproj:fx_overlay.png">
          <transform>
            <scale value="6.8,12.1" />
          </transform>
        </shape>
      </scene>
    `;

    const project = parseProject(xml);
    const linked = [
      { uri: 'amproj:WM FENXDZ [1].png', blob: fakeBlob(600_000, 'image/png') },
      { uri: 'amproj:WM FENXDZ [2].png', blob: fakeBlob(580_000, 'image/png') },
      { uri: 'amproj:WM FENXDZ [3].png', blob: fakeBlob(900_000, 'image/png') },
      { uri: 'amproj:IMG-WA0076.jpg', blob: fakeBlob(49_000, 'image/png') },
      { uri: 'amproj:tiny.jpg', blob: fakeBlob(2_000, 'image/jpeg') },
      { uri: 'amproj:fx_overlay.png', blob: fakeBlob(420_000, 'image/png') },
    ];

    const summary = detectProjectMediaSlots(project, linked);
    expect(summary.photoSlots.map((s) => s.uri)).toEqual([
      'amproj:WM FENXDZ [1].png',
      'amproj:WM FENXDZ [2].png',
      'amproj:WM FENXDZ [3].png',
    ]);
    // Silent preset (no audio/video bundled)
    expect(projectHasBundledAudio(summary)).toBe(false);
  });
});
