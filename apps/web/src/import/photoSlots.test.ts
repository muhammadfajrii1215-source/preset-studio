import { describe, expect, it } from 'vitest';
import { parseProject } from '@web-motion/am-core';
import { detectProjectMediaSlots } from './photoSlots.js';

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
    // Sorted by firstStartTimeMs: foto1.png (0ms) comes before 929698 (2000ms)
    expect(summary.photoSlots[0]?.label).toBe('Foto 1');
    expect(summary.photoSlots[0]?.uri).toBe('amproj:foto1.png');
    expect(summary.photoSlots[0]?.usageCount).toBe(1);

    expect(summary.photoSlots[1]?.label).toBe('Foto 2');
    expect(summary.photoSlots[1]?.uri).toBe('content://media/external/images/media/929698');
    expect(summary.photoSlots[1]?.usageCount).toBe(2);

    expect(summary.bundledMedia).toHaveLength(2);
    expect(summary.bundledMedia.map((m) => m.kind)).toEqual(['audio', 'video']);
  });
});
