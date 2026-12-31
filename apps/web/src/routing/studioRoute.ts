export type StudioRoute =
  | { kind: 'landing' }
  | { kind: 'preset'; slug?: string }
  | { kind: 'pro' };

const PRESET_SLUG_HASH_RE = /^#\/p\/([a-z0-9_-]+)\/?$/i;

/**
 * Parses URL hash (plus optional `?mode=editor` legacy query param) into a canonical studio route.
 */
export function parseStudioHash(hash: string, search = ''): StudioRoute {
  const cleanHash = (hash || '').trim();
  if (/^#\/pro\/?$/i.test(cleanHash)) {
    return { kind: 'pro' };
  }
  const presetMatch = PRESET_SLUG_HASH_RE.exec(cleanHash);
  if (presetMatch?.[1]) {
    return { kind: 'preset', slug: presetMatch[1].toLowerCase() };
  }
  if (/^#\/edit\/?$/i.test(cleanHash)) {
    return { kind: 'preset' };
  }
  if (!cleanHash && search) {
    try {
      const params = new URLSearchParams(search);
      if (params.get('mode') === 'editor') {
        return { kind: 'pro' };
      }
    } catch {
      // ignore malformed search string
    }
  }
  return { kind: 'landing' };
}

/**
 * Builds the canonical hash URL for a studio route (`''`, `'#/p/<slug>'`, `'#/edit'`, `'#/pro'`).
 */
export function buildStudioHash(route: StudioRoute): string {
  if (route.kind === 'pro') return '#/pro';
  if (route.kind === 'preset') {
    const cleanSlug = (route.slug || '').trim().toLowerCase();
    if (cleanSlug && /^[a-z0-9_-]+$/.test(cleanSlug)) {
      return `#/p/${cleanSlug}`;
    }
    return '#/edit';
  }
  return '';
}
