import { describe, expect, it } from 'vitest';
import { buildStudioHash, parseStudioHash } from './studioRoute.js';

describe('studioRoute', () => {
  it('parses landing, catalog preset slug, custom edit, pro editor, and legacy ?mode=editor', () => {
    expect(parseStudioHash('')).toEqual({ kind: 'landing' });
    expect(parseStudioHash('#/')).toEqual({ kind: 'landing' });
    expect(parseStudioHash('#/p/satopreset')).toEqual({ kind: 'preset', slug: 'satopreset' });
    expect(parseStudioHash('#/p/Lut_Preset/')).toEqual({ kind: 'preset', slug: 'lut_preset' });
    expect(parseStudioHash('#/edit')).toEqual({ kind: 'preset' });
    expect(parseStudioHash('#/pro')).toEqual({ kind: 'pro' });
    expect(parseStudioHash('', '?mode=editor')).toEqual({ kind: 'pro' });
    expect(parseStudioHash('#/p/satopreset', '?mode=editor')).toEqual({
      kind: 'preset',
      slug: 'satopreset',
    });
  });

  it('falls back to landing for invalid slugs or unknown hashes', () => {
    expect(parseStudioHash('#/p/invalid slug!')).toEqual({ kind: 'landing' });
    expect(parseStudioHash('#/p/../secret')).toEqual({ kind: 'landing' });
    expect(parseStudioHash('#/unknown')).toEqual({ kind: 'landing' });
  });

  it('builds canonical hashes and round-trips cleanly', () => {
    expect(buildStudioHash({ kind: 'landing' })).toBe('');
    expect(buildStudioHash({ kind: 'pro' })).toBe('#/pro');
    expect(buildStudioHash({ kind: 'preset', slug: 'satopreset' })).toBe('#/p/satopreset');
    expect(buildStudioHash({ kind: 'preset' })).toBe('#/edit');
    expect(buildStudioHash({ kind: 'preset', slug: 'bad/slug' })).toBe('#/edit');

    expect(parseStudioHash(buildStudioHash({ kind: 'preset', slug: 'ft521' }))).toEqual({
      kind: 'preset',
      slug: 'ft521',
    });
    expect(parseStudioHash(buildStudioHash({ kind: 'pro' }))).toEqual({ kind: 'pro' });
    expect(parseStudioHash(buildStudioHash({ kind: 'landing' }))).toEqual({ kind: 'landing' });
  });
});
