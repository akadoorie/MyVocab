import { describe, expect, it } from 'vitest';
import { makeIdiom, makeTerm, meaning } from '../test-fixtures';
import { searchWords, termGaps } from './derived';

describe('termGaps', () => {
  it('lists missing translations, explanations, playability and hints per language', () => {
    const gaps = termGaps(makeTerm(), ['en', 'he', 'ar']);
    expect(gaps).toEqual([
      { kind: 'no_explanation', lang: 'he' },
      { kind: 'no_translation', lang: 'ar' },
      { kind: 'no_explanation', lang: 'ar' },
      { kind: 'not_playable', lang: 'ar' },
    ]);
  });

  it('marks a term with no hints in any meaning', () => {
    const noHints = makeIdiom({ meanings: [meaning({ explanations: { he: 'x', en: 'y' } })] });
    expect(termGaps(noHints, ['en'])).toEqual([{ kind: 'no_hints', lang: '' }]);
  });
});

describe('searchWords', () => {
  it('returns the distinct normalized words of a text', () => {
    expect(searchWords('Once in a blue moon, once!')).toEqual(['once', 'in', 'a', 'blue', 'moon']);
    expect(searchWords('  ')).toEqual([]);
    expect(searchWords('מַחַט בערימת-שחת')).toEqual(['מחט', 'בערימת', 'שחת']);
  });
});
