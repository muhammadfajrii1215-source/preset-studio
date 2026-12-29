import type { EffectCatalog } from '@web-motion/am-render';

export const EMPTY_EFFECT_CATALOG: EffectCatalog = {
  effects: [],
  shapes: [],
  engineShaders: [],
};

let cachedCatalogPromise: Promise<EffectCatalog> | null = null;

export function loadEffectCatalog(): Promise<EffectCatalog> {
  if (!cachedCatalogPromise) {
    const base = typeof import.meta.env?.BASE_URL === 'string' ? import.meta.env.BASE_URL : '/';
    const url = `${base.endsWith('/') ? base : `${base}/`}effects-catalog.json`;
    cachedCatalogPromise = fetch(url, { cache: 'force-cache' })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to fetch effects catalog (HTTP ${res.status})`);
        }
        const data = (await res.json()) as EffectCatalog;
        if (!data || !Array.isArray(data.effects) || !Array.isArray(data.shapes)) {
          throw new Error('Invalid effects catalog payload');
        }
        return data;
      })
      .catch((err) => {
        console.warn('[preset-studio] Effects catalog unavailable, falling back to empty catalog:', err);
        cachedCatalogPromise = null;
        return EMPTY_EFFECT_CATALOG;
      });
  }
  return cachedCatalogPromise;
}
