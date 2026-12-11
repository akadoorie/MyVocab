import { describe, expect, it } from 'vitest';
import { directionKey, offeredDirections, resolveDefaultDirection } from './directions';

const keys = (active: string[], off: string[]) =>
  offeredDirections(active, off).map((d) => directionKey(d.langSource, d.langTarget));

describe('directions (D-259)', () => {
  it('offers every direction of the active languages, translations first', () => {
    expect(keys(['en', 'he'], [])).toEqual(['en:he', 'he:en', 'en:en', 'he:he']);
  });

  it('leaves out the directions that are off, one way only', () => {
    expect(keys(['en', 'he', 'ar'], ['ar:en', 'ar:ar'])).toEqual([
      'en:he',
      'en:ar',
      'he:en',
      'he:ar',
      'ar:he',
      'en:en',
      'he:he',
    ]);
    // A language that isn't active has none, whatever is stored for it.
    expect(keys(['en'], ['he:en'])).toEqual(['en:en']);
  });

  it('starts with the stored default, or with one that is on', () => {
    const stored = { langSource: 'en', langTarget: 'he' };
    expect(resolveDefaultDirection(stored, ['en', 'he'], ['he:en'])).toEqual(stored);
    // Hebrew is inactive: English to English, unless that is off.
    expect(resolveDefaultDirection(stored, ['en', 'ar'], [])).toEqual({
      langSource: 'en',
      langTarget: 'en',
    });
    expect(resolveDefaultDirection(stored, ['en', 'ar'], ['en:en', 'en:ar'])).toEqual({
      langSource: 'ar',
      langTarget: 'en',
    });
  });
});
