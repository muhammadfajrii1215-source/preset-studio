import type { AmLayer, AmProject } from '@web-motion/am-core';

export type DetectedSlotCategory = 'instruction' | 'watermark' | 'overlay_watermark' | 'design';

export interface DetectedTextOrOverlaySlot {
  /** Unique path key across root & nested scenes, e.g. "layer-12" or "embed-5/layer-3" */
  pathKey: string;
  /** Chain of layer IDs from root scene down to the target layer */
  layerIdPath: string[];
  /** 'text' for <text> layers, 'overlay' for suspicious image/shape watermark/instruction overlays */
  kind: 'text' | 'overlay';
  category: DetectedSlotCategory;
  /** Layer label from AM XML */
  label: string;
  /** Current text content (for kind === 'text') */
  textContent: string;
  /** Original text content when project was first loaded */
  originalTextContent: string;
  /** Whether the layer is currently hidden */
  hidden: boolean;
  /** Original hidden state from the XML */
  originalHidden: boolean;
  /** Start/end time in ms */
  startTimeMs: number;
  endTimeMs: number;
  /** Matched rule labels / keywords explaining why it was flagged */
  matchedReasons: string[];
  /** Nested scene label if inside an embedScene */
  nestedInLabel?: string;
}

export interface TextOverlayDetectionSummary {
  /** All flagged instruction + watermark + overlay_watermark items */
  flaggedSlots: DetectedTextOrOverlaySlot[];
  /** Regular design/lyric/title text layers that can still be edited or hidden */
  designTextSlots: DetectedTextOrOverlaySlot[];
  /** Combined sorted list (flagged first, then design text) */
  allSlots: DetectedTextOrOverlaySlot[];
}

interface PatternRule {
  label: string;
  regex: RegExp;
}

/**
 * Extended list of placeholder / instruction text patterns commonly left by
 * Alight Motion preset creators (English, Indonesian, Malay, TikTok slang).
 */
export const INSTRUCTION_TEXT_RULES: PatternRule[] = [
  // Direct "your/ur photo/picture/video/text"
  {
    label: 'ur/your picture',
    regex: /\b(?:ur|your|yr|u'?r)\s+(?:pic|pict|picture|photo|foto|img|image|gambar|vid|video|clip|media|bg|background|face|edit|edits|ava|avatar|pfp)\b/i,
  },
  {
    label: 'ur/your text/name',
    regex: /\b(?:ur|your|yr)\s+(?:text|teks|name|nama|title|judul|wm|watermark|logo|username|user|handle|caption|lyrics?|lirik)\b/i,
  },
  // Action verbs in English
  {
    label: 'insert/put/add/replace photo',
    regex: /\b(?:insert|put|place|add|replace|change|swap|drop|upload|paste|select|choose|use)\s+(?:ur|your|a|the|new)?\s*(?:pic|pict|picture|photo|foto|img|image|gambar|vid|video|clip|media|text|teks|name|nama|here|me|this)\b/i,
  },
  {
    label: 'tap/click to replace',
    regex: /\b(?:tap|click|klik|pencet|tekan)\s+(?:to\s+|untuk\s+)?(?:replace|change|edit|ganti|ubah|isi)\b/i,
  },
  {
    label: 'photo/text here',
    regex: /\b(?:pic|pict|picture|photo|foto|img|image|gambar|vid|video|clip|media|text|teks|name|nama|title|judul|subtitle|caption|lyrics?|lirik)\s+(?:here|disini|di\s+sini)\b/i,
  },
  // Indonesian / Malay creator instructions
  {
    label: 'foto/gambar/teks kamu',
    regex: /\b(?:foto|photo|gambar|video|vid|klip|teks|text|nama|judul|wm)\s*(?:kamu|mu|lu|lo|loe|anda|kalian|sendiri)\b/i,
  },
  {
    label: 'ganti/taruh/masukin foto',
    regex: /\b(?:ganti|ubah|tukar|taruh|taro|masukin|masukkan|isi|tempel|pilih|pakai|pake|pasang|crop|potong)\s+(?:foto|photo|gambar|pic|pict|video|vid|teks|text|nama|lagu|musik|audio|disini|di\s+sini|ini)\b/i,
  },
  {
    label: 'slot/tempat/ukuran foto',
    regex: /\b(?:slot|tempat|bagian|ukuran|rasio|size|ratio|khusus|untuk|buat)\s+(?:foto|photo|pic|pict|picture|gambar|video|media)\b/i,
  },
  // Delete / hide instructions
  {
    label: 'delete/hapus layer',
    regex: /\b(?:delete|remove|hide|turn\s+off|disable|hapus|hilangkan|buang|matikan|sembunyikan)\s+(?:this|me|layer|text|teks|ini|kalau|jika|klo|kl|setelah|udah|sudah)\b/i,
  },
  {
    label: 'jangan lupa / CTA',
    regex: /\b(?:jangan\s+lupa|jgn\s+lupa|don'?t\s+forget|subscribe|follow\s+me|follow\s+for|like\s*(?:&|and|dan)?\s*(?:share|komen|comment|sub)|tag\s+(?:me|aku|gua|gw)|repost|no\s+reupload|dilarang\s+reupload|no\s+colong|jangan\s+colong|jgn\s+colong|jangan\s+hapus\s+wm|jgn\s+hapus\s+wm)\b/i,
  },
  // Explicit placeholder words
  {
    label: 'placeholder/sample',
    regex: /\b(?:placeholder|sample\s+(?:photo|pic|image|text|video)|dummy\s*(?:photo|pic|text)?|example\s+(?:photo|pic|text)|contoh\s+(?:foto|gambar|teks)|preview\s+only|template\s+only)\b/i,
  },
  // Aspect ratio stamps (e.g. "9:16", "1:1", "4:5", "16:9")
  {
    label: 'rasio aspek (9:16 / 1:1)',
    regex: /(?:^|[\s([\-|])(?:9\s*[:x×/]\s*16|1\s*[:x×/]\s*1|16\s*[:x×/]\s*9|4\s*[:x×/]\s*5|3\s*[:x×/]\s*4|4\s*[:x×/]\s*3|2\s*[:x×/]\s*3|21\s*[:x×/]\s*9)(?:$|[\s)\]\-|,.:])/i,
  },
  // Numbered slot markers (e.g. "foto 1", "pic 2", "photo #3", "slot 1")
  {
    label: 'label slot bernomor',
    regex: /\b(?:foto|photo|pic|pict|picture|img|image|gambar|slot|clip|video|vid|slide)\s*#?\s*\d{1,3}\b/i,
  },
];

/**
 * Extended list of creator watermark / credit / social handle patterns.
 */
export const WATERMARK_TEXT_RULES: PatternRule[] = [
  {
    label: 'handle @username',
    regex: /(?:^|\s)@[a-z0-9._]{2,32}\b/i,
  },
  {
    label: 'watermark / wm',
    regex: /\b(?:watermark|water\s*mark|tanda\s*air|wm)\b/i,
  },
  {
    label: 'credit / preset by',
    regex: /\b(?:preset|template|xml|edit|edits|edited|made|created|designed|original|video|am|cc|ib|inspo|credit|credits|author|creator|kreator)\s*(?:by|oleh|:)\s*\S+/i,
  },
  {
    label: 'cr/ib/sc/ac/tt/ig/yt tag',
    regex: /(?:^|\s)(?:cr|ib|sc|ac|tt|ig|yt|fb|twt|x)\s*[:.\-]\s*[@a-z0-9._]{2,}/i,
  },
  {
    label: 'platform sosmed',
    regex: /\b(?:tiktok|tik\s*tok|instagram|insta|youtube|youtu\.be|alight\s*motion|capcut|xml\s*preset|am\s*preset|preset\s*am|linktr\.ee|bio\s*link|link\s*(?:di|in)\s*bio)\b/i,
  },
  {
    label: 'copyright / all rights',
    regex: /(?:©|\bcopyright\b|\ball\s+rights\s+reserved\b|\bdo\s+not\s+steal\b|\bdon'?t\s+steal\b|\bno\s+steal\b|\bremake\s+by\b)/i,
  },
];

/**
 * Label/filename patterns for non-text overlay layers (e.g. transparent PNG watermarks
 * or baked-in instruction overlays).
 */
export const OVERLAY_WATERMARK_LABEL_RULES: PatternRule[] = [
  {
    label: 'label watermark/wm',
    regex: /\b(?:wm|watermark|water\s*mark|tanda\s*air|credit|credits|logo\s*wm|creator|kreator)\b/i,
  },
  {
    label: 'label instruksi/placeholder',
    regex: /\b(?:ur\s*pic|your\s*pic|ur\s*photo|your\s*photo|placeholder|instruksi|instruction|guide|panduan|hapus|delete\s*me|remove\s*me|ganti\s*foto|teks\s*wm)\b/i,
  },
  {
    label: 'label handle @',
    regex: /(?:^|\s)@[a-z0-9._]{2,32}\b/i,
  },
];

/**
 * Parse a comma- or newline-separated list of user-supplied banned words/phrases.
 */
export function parseCustomBannedTerms(raw: string): string[] {
  return raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

function matchRules(text: string, rules: PatternRule[]): string[] {
  const matched: string[] = [];
  for (const rule of rules) {
    if (rule.regex.test(text)) {
      matched.push(rule.label);
    }
  }
  return matched;
}

function matchCustomTerms(text: string, customTerms: string[]): string[] {
  if (!customTerms.length) return [];
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const term of customTerms) {
    if (lower.includes(term.toLowerCase())) {
      matched.push(`kata terlarang: "${term}"`);
    }
  }
  return matched;
}

function isMediaOverlayCandidate(layer: AmLayer): boolean {
  if (layer.tag === 'text' || layer.tag === 'audio' || layer.tag === 'camera' || layer.tag === 'nullobj' || layer.tag === 'embedScene') {
    return false;
  }
  const hasImage = Boolean(layer.fillImage || (layer.tag === 'image' && layer.src));
  return hasImage || layer.tag === 'drawing';
}

export function detectTextAndOverlaySlots(
  project: AmProject,
  customBannedTerms: string[] = [],
): TextOverlayDetectionSummary {
  const flaggedSlots: DetectedTextOrOverlaySlot[] = [];
  const designTextSlots: DetectedTextOrOverlaySlot[] = [];

  const visitLayers = (
    layers: AmLayer[],
    parentPath: string[],
    nestedInLabel?: string,
  ) => {
    for (const layer of layers) {
      const layerIdPath = [...parentPath, layer.id];
      const pathKey = layerIdPath.join('/');

      if (layer.tag === 'text' && layer.text) {
        const content = (layer.text.content ?? '').trim();
        const label = (layer.label ?? '').trim();
        const combined = `${label}\n${content}`.trim();

        const instrMatches = matchRules(combined, INSTRUCTION_TEXT_RULES);
        const wmMatches = matchRules(combined, WATERMARK_TEXT_RULES);
        const customMatches = matchCustomTerms(combined, customBannedTerms);

        let category: DetectedSlotCategory = 'design';
        let matchedReasons: string[] = [];

        if (instrMatches.length > 0 || customMatches.length > 0) {
          category = 'instruction';
          matchedReasons = [...customMatches, ...instrMatches, ...wmMatches];
        } else if (wmMatches.length > 0) {
          category = 'watermark';
          matchedReasons = wmMatches;
        }

        const slot: DetectedTextOrOverlaySlot = {
          pathKey,
          layerIdPath,
          kind: 'text',
          category,
          label: label || `Teks #${layer.id}`,
          textContent: layer.text.content ?? '',
          originalTextContent: layer.text.content ?? '',
          hidden: Boolean(layer.hidden),
          originalHidden: Boolean(layer.hidden),
          startTimeMs: layer.startTime,
          endTimeMs: layer.endTime,
          matchedReasons: Array.from(new Set(matchedReasons)),
          nestedInLabel,
        };

        if (category === 'design') {
          designTextSlots.push(slot);
        } else {
          flaggedSlots.push(slot);
        }
      } else if (isMediaOverlayCandidate(layer)) {
        const label = (layer.label ?? '').trim();
        const srcName = (layer.fillImage ?? layer.src ?? '').trim();
        const combined = `${label} ${srcName}`.trim();
        const overlayMatches = matchRules(combined, OVERLAY_WATERMARK_LABEL_RULES);
        const customMatches = matchCustomTerms(combined, customBannedTerms);

        if (overlayMatches.length > 0 || customMatches.length > 0) {
          flaggedSlots.push({
            pathKey,
            layerIdPath,
            kind: 'overlay',
            category: 'overlay_watermark',
            label: label || srcName || `Overlay #${layer.id}`,
            textContent: '',
            originalTextContent: '',
            hidden: Boolean(layer.hidden),
            originalHidden: Boolean(layer.hidden),
            startTimeMs: layer.startTime,
            endTimeMs: layer.endTime,
            matchedReasons: Array.from(new Set([...customMatches, ...overlayMatches])),
            nestedInLabel,
          });
        }
      }

      if (layer.nestedScene && layer.nestedScene.layers.length > 0) {
        visitLayers(
          layer.nestedScene.layers,
          layerIdPath,
          nestedInLabel ?? layer.label ?? layer.nestedScene.scene.title,
        );
      }
    }
  };

  visitLayers(project.layers, []);

  // Sort flagged: instruction first, then watermark, then overlay_watermark, then by startTime
  const order: Record<DetectedSlotCategory, number> = {
    instruction: 0,
    watermark: 1,
    overlay_watermark: 2,
    design: 3,
  };
  flaggedSlots.sort(
    (a, b) => order[a.category] - order[b.category] || a.startTimeMs - b.startTimeMs,
  );
  designTextSlots.sort((a, b) => a.startTimeMs - b.startTimeMs);

  return {
    flaggedSlots,
    designTextSlots,
    allSlots: [...flaggedSlots, ...designTextSlots],
  };
}

export interface LayerPatch {
  hidden?: boolean;
  textContent?: string;
}

/**
 * Immutably patch one or more layers by their pathKey (supports root and nestedScene layers).
 */
export function applyLayerPatchesToProject(
  project: AmProject,
  patchesByPathKey: Record<string, LayerPatch>,
): AmProject {
  if (Object.keys(patchesByPathKey).length === 0) return project;

  const patchLayers = (layers: AmLayer[], parentPath: string[]): AmLayer[] => {
    let changed = false;
    const next = layers.map((layer) => {
      const layerIdPath = [...parentPath, layer.id];
      const pathKey = layerIdPath.join('/');
      const patch = patchesByPathKey[pathKey];

      let updatedLayer = layer;
      if (patch) {
        const nextHidden = patch.hidden !== undefined ? patch.hidden : updatedLayer.hidden;
        const nextText =
          patch.textContent !== undefined && updatedLayer.text
            ? { ...updatedLayer.text, content: patch.textContent }
            : updatedLayer.text;

        if (nextHidden !== updatedLayer.hidden || nextText !== updatedLayer.text) {
          updatedLayer = {
            ...updatedLayer,
            hidden: nextHidden,
            text: nextText,
          };
          changed = true;
        }
      }

      if (updatedLayer.nestedScene) {
        const nextNestedLayers = patchLayers(updatedLayer.nestedScene.layers, layerIdPath);
        if (nextNestedLayers !== updatedLayer.nestedScene.layers) {
          updatedLayer = {
            ...updatedLayer,
            nestedScene: {
              ...updatedLayer.nestedScene,
              layers: nextNestedLayers,
            },
          };
          changed = true;
        }
      }

      return updatedLayer;
    });

    return changed ? next : layers;
  };

  const nextLayers = patchLayers(project.layers, []);
  if (nextLayers === project.layers) return project;
  return {
    ...project,
    layers: nextLayers,
  };
}
