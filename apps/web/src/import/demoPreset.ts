/**
 * Built-in procedural demo preset so portfolio visitors can try the full
 * WebGL2 studio immediately without needing an external Alight Motion link.
 */
import { parseProject } from '@web-motion/am-core';
import type { ResolvedPackageMedia, UnpackedProjectPackage } from './projectPackage.js';

export const DEMO_PHOTO_1_URI = 'am:demo_photo_1.png';
export const DEMO_PHOTO_2_URI = 'am:demo_photo_2.png';

export const DEMO_PRESET_XML = `<?xml version="1.0" encoding="utf-8"?>
<scene title="Demo — Sunset Beat Edit" width="1080" height="1920" exportWidth="1080" exportHeight="1920" precompose="dynamicResolution" bgcolor="#ff0b1020" totalTime="4500" fps="60" modifiedTime="1700000000000" amver="1028425" ffver="106" am="com.alightcreative.motion/5.0" amplatform="android" retime="freeze" retimeAdaptFPS="false">
  <media uri="${DEMO_PHOTO_1_URI}" filename="demo_photo_1.png" type="image/png" width="1080" height="1920" />
  <media uri="${DEMO_PHOTO_2_URI}" filename="demo_photo_2.png" type="image/png" width="1080" height="1920" />
  <shape id="101" label="Accent Card" startTime="0" endTime="4500" fillType="color" s=".rect">
    <transform>
      <location value="540.000000,960.000000,0.000000" />
      <scale value="1.000000,1.000000" />
      <opacity value="0.220000" />
    </transform>
    <fillColor value="#ff22c55e" />
    <property name="size" type="vec2" value="540.000000,960.000000" />
  </shape>
  <shape id="102" label="Foto 1" startTime="0" endTime="2350" fillType="media" fillImage="${DEMO_PHOTO_1_URI}" s=".rect">
    <transform>
      <location>
        <kf t="0.000000" v="540.000000,960.000000,0.000000" />
        <kf t="0.350000" v="540.000000,940.000000,0.000000" e="cubicBezier 0.22 1.0 0.36 1.0" />
        <kf t="1.000000" v="540.000000,920.000000,0.000000" />
      </location>
      <scale>
        <kf t="0.000000" v="1.260000,1.260000" />
        <kf t="0.280000" v="1.000000,1.000000" e="cubicBezier 0.16 1.0 0.3 1.0" />
        <kf t="0.880000" v="1.040000,1.040000" />
        <kf t="1.000000" v="1.180000,1.180000" />
      </scale>
      <rotation>
        <kf t="0.000000" v="-3.500000" />
        <kf t="0.350000" v="0.000000" e="cubicBezier 0.22 1.0 0.36 1.0" />
        <kf t="1.000000" v="1.800000" />
      </rotation>
      <opacity>
        <kf t="0.000000" v="0.000000" />
        <kf t="0.120000" v="1.000000" />
        <kf t="0.880000" v="1.000000" />
        <kf t="1.000000" v="0.000000" />
      </opacity>
    </transform>
    <property name="size" type="vec2" value="540.000000,960.000000" />
  </shape>
  <shape id="103" label="Foto 2" startTime="2150" endTime="4500" fillType="media" fillImage="${DEMO_PHOTO_2_URI}" s=".rect">
    <transform>
      <location>
        <kf t="0.000000" v="610.000000,960.000000,0.000000" />
        <kf t="0.280000" v="540.000000,960.000000,0.000000" e="cubicBezier 0.2 1.0 0.35 1.0" />
        <kf t="1.000000" v="540.000000,960.000000,0.000000" />
      </location>
      <scale>
        <kf t="0.000000" v="1.220000,1.220000" />
        <kf t="0.300000" v="1.020000,1.020000" e="cubicBezier 0.16 1.0 0.3 1.0" />
        <kf t="1.000000" v="1.080000,1.080000" />
      </scale>
      <rotation>
        <kf t="0.000000" v="3.200000" />
        <kf t="0.300000" v="0.000000" e="cubicBezier 0.22 1.0 0.36 1.0" />
        <kf t="1.000000" v="-1.200000" />
      </rotation>
      <opacity>
        <kf t="0.000000" v="0.000000" />
        <kf t="0.140000" v="1.000000" />
        <kf t="0.900000" v="1.000000" />
        <kf t="1.000000" v="0.000000" />
      </opacity>
    </transform>
    <property name="size" type="vec2" value="540.000000,960.000000" />
  </shape>
  <shape id="104" label="Accent Strip" startTime="0" endTime="4500" fillType="color" s=".rect">
    <transform>
      <location value="540.000000,1595.000000,0.000000" />
      <scale>
        <kf t="0.000000" v="0.000000,1.000000" />
        <kf t="0.180000" v="1.000000,1.000000" e="cubicBezier 0.16 1.0 0.3 1.0" />
        <kf t="1.000000" v="1.000000,1.000000" />
      </scale>
      <opacity value="0.920000" />
    </transform>
    <fillColor value="#fffacc15" />
    <property name="size" type="vec2" value="180.000000,6.000000" />
  </shape>
  <text id="105" label="Title Text" startTime="120" endTime="4500" fillType="color" wrapWidth="960" align="center" size="26">
    <transform>
      <location>
        <kf t="0.000000" v="540.000000,1470.000000,0.000000" />
        <kf t="0.220000" v="540.000000,1415.000000,0.000000" e="cubicBezier 0.16 1.0 0.3 1.0" />
        <kf t="1.000000" v="540.000000,1410.000000,0.000000" />
      </location>
      <opacity>
        <kf t="0.000000" v="0.000000" />
        <kf t="0.140000" v="1.000000" />
        <kf t="0.920000" v="1.000000" />
        <kf t="1.000000" v="0.000000" />
      </opacity>
    </transform>
    <fillColor value="#ffffffff" />
    <content>PRESET STUDIO</content>
  </text>
  <text id="106" label="Subtitle" startTime="280" endTime="4500" fillType="color" wrapWidth="920" align="center" size="14">
    <transform>
      <location value="540.000000,1515.000000,0.000000" />
      <opacity>
        <kf t="0.000000" v="0.000000" />
        <kf t="0.180000" v="0.920000" />
        <kf t="0.920000" v="0.920000" />
        <kf t="1.000000" v="0.000000" />
      </opacity>
    </transform>
    <fillColor value="#ffe2e8f0" />
    <content>Ganti foto ini dengan fotomu</content>
  </text>
</scene>`;

// 1x1 transparent PNG fallback for non-DOM environments (unit tests)
const MINIMAL_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
  0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5,
  0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

async function renderDemoPosterBlob(variant: 'sunset' | 'emerald'): Promise<Blob> {
  if (typeof document === 'undefined') {
    return new Blob([MINIMAL_PNG_BYTES], { type: 'image/png' });
  }
  const w = 720;
  const h = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Blob([MINIMAL_PNG_BYTES], { type: 'image/png' });
  }

  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (variant === 'sunset') {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.42, '#7c3aed');
    grad.addColorStop(0.75, '#f97316');
    grad.addColorStop(1, '#facc15');
  } else {
    grad.addColorStop(0, '#042f2e');
    grad.addColorStop(0.45, '#0f766e');
    grad.addColorStop(0.8, '#22c55e');
    grad.addColorStop(1, '#bef264');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle decorative circles
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.arc(variant === 'sunset' ? w * 0.72 : w * 0.28, h * 0.26, 200, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.beginPath();
  ctx.arc(variant === 'sunset' ? w * 0.25 : w * 0.74, h * 0.62, 240, 0, Math.PI * 2);
  ctx.fill();

  // Horizon silhouette shape
  ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.74);
  ctx.quadraticCurveTo(w * 0.35, h * 0.64, w * 0.7, h * 0.72);
  ctx.quadraticCurveTo(w * 0.9, h * 0.76, w, h * 0.7);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Label badge
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(variant === 'sunset' ? 'FOTO 01' : 'FOTO 02', w / 2, h * 0.45);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.font = '600 26px system-ui, sans-serif';
  ctx.fillText('Contoh Slot Media', w / 2, h * 0.495);

  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((blob) => {
      resolve(blob ?? new Blob([MINIMAL_PNG_BYTES], { type: 'image/png' }));
    }, 'image/png');
  });
}

export async function buildDemoPresetPackage(): Promise<UnpackedProjectPackage> {
  const parsed = parseProject(DEMO_PRESET_XML);
  const [blob1, blob2] = await Promise.all([
    renderDemoPosterBlob('sunset'),
    renderDemoPosterBlob('emerald'),
  ]);

  const linkedMedia: ResolvedPackageMedia[] = [
    {
      uri: DEMO_PHOTO_1_URI,
      fileName: 'demo_photo_1.png',
      mimeType: 'image/png',
      blob: blob1,
      entryPath: 'media/demo_photo_1.png',
    },
    {
      uri: DEMO_PHOTO_2_URI,
      fileName: 'demo_photo_2.png',
      mimeType: 'image/png',
      blob: blob2,
      entryPath: 'media/demo_photo_2.png',
    },
  ];

  return {
    kind: 'xml',
    sourceName: 'demo-preset-studio.xml',
    scenes: [
      {
        xml: DEMO_PRESET_XML,
        fileName: 'demo-preset-studio.xml',
        title: parsed.scene.title || 'Demo — Sunset Beat Edit',
        width: parsed.scene.width,
        height: parsed.scene.height,
        fps: parsed.scene.fps,
        totalTime: parsed.scene.totalTime,
        layerCount: parsed.layers.length,
        mediaCount: parsed.media.length,
        linkedMedia,
        missingMediaUris: [],
      },
    ],
    fonts: [],
    totalEntries: 1 + linkedMedia.length,
  };
}
