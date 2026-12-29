import { describe, expect, it } from 'vitest';
import { parseProject, serializeProject } from '@web-motion/am-core';
import { detectProjectMediaSlots } from './photoSlots.js';
import { buildDemoPresetPackage, DEMO_PRESET_XML } from './demoPreset.js';

describe('demoPreset', () => {
  it('parses cleanly and round-trips through serializeProject', () => {
    const parsed = parseProject(DEMO_PRESET_XML);
    expect(parsed.scene.width).toBe(1080);
    expect(parsed.scene.height).toBe(1920);
    expect(parsed.layers.length).toBeGreaterThanOrEqual(4);

    const serialized = serializeProject(parsed);
    const reparsed = parseProject(serialized);
    expect(reparsed.layers.length).toBe(parsed.layers.length);
    expect(reparsed.media.length).toBe(parsed.media.length);
  });

  it('builds a package with at least 2 detectable photo slots and linked blobs', async () => {
    const pkg = await buildDemoPresetPackage();
    expect(pkg.scenes.length).toBe(1);
    const scene = pkg.scenes[0]!;
    expect(scene.linkedMedia.length).toBe(2);
    const slots = detectProjectMediaSlots(parseProject(scene.xml));
    expect(slots.photoSlots.length).toBe(2);
  });
});
