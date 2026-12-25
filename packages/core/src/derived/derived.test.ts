import { describe, expect, it } from 'vitest';
import { makeTerm, meaning } from '../test-fixtures';
import { searchWords, unusedMeanings } from './derived';

describe('unusedMeanings (D-301)', () => {
  const he = { termId: 't-he', lang: 'he', text: 'מילה' };
  const enSynonym = { termId: 't-en', lang: 'en', text: 'word' };
  it('counts a meaning with no gloss and no term in another language', () => {
    const term = makeTerm({
      meanings: [
        meaning({ meaningId: 'alone' }),
        meaning({ meaningId: 'synonyms only', terms: [enSynonym] }),
        meaning({ meaningId: 'translated', terms: [he] }),
        meaning({ meaningId: 'gloss in another language', glosses: { ar: 'x' } }),
        meaning({ meaningId: 'own gloss', glosses: { en: 'x' } }),
      ],
    });
    expect(unusedMeanings(term, ['en', 'he', 'ar'])).toBe(2);
  });

  it('a term with every meaning shown has none; one with no meanings has none either', () => {
    expect(unusedMeanings(makeTerm(), ['en', 'he'])).toBe(0);
    expect(unusedMeanings(makeTerm({ meanings: [] }), ['en', 'he'])).toBe(0);
  });
});

describe('searchWords', () => {
  it('returns the distinct normalized words of a text', () => {
    expect(searchWords('Once in a blue moon, once!')).toEqual(['once', 'in', 'a', 'blue', 'moon']);
    expect(searchWords('  ')).toEqual([]);
    expect(searchWords('מַחַט בערימת-שחת')).toEqual(['מחט', 'בערימת', 'שחת']);
  });
});
