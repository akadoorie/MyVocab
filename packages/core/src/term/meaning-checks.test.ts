import { describe, expect, it } from 'vitest';
import { glossWords, meaningWarnings, sameWord, type CheckedMeaning } from './meaning-checks';

// Placeholder terms only.
const m = (
  id: string,
  glosses: Record<string, string>,
  terms: [string, string][],
): CheckedMeaning => ({
  id,
  glosses,
  terms: terms.map(([termId, lang]) => ({ termId, lang })),
});
const kinds = (w: ReturnType<typeof meaningWarnings>, id: string) =>
  (w.get(id) ?? []).map((x) => x.kind);

describe('words for comparing glosses (D-288)', () => {
  it('no vowels, no plural, no short or empty words; Hebrew prefixes are kept', () => {
    expect([...glossWords('הַדּוּגְמָה של the samples, glass')]).toEqual(['הדוגמה', 'sample', 'glass']);
  });

  it('the same word with a Hebrew prefix, never by cutting a letter that is its own', () => {
    expect(sameWord('השוקרן', 'שוקרן')).toBe('שוקרן');
    expect(sameWord('ושבצת', 'שבצת')).toBe('שבצת');
    expect(sameWord('שוקרן', 'מוקרן')).toBeNull();
    expect(sameWord('טשוקרן', 'שוקרן')).toBeNull();
    expect(sameWord('sample', 'sample')).toBe('sample');
  });
});

describe('meaningWarnings (D-289)', () => {
  it('alike glosses two steps apart: B and C share no term, but each shares one with A', () => {
    const w = meaningWarnings([
      m('A', { he: 'שרטוט דוגמה' }, [
        ['en-1', 'en'],
        ['he-1', 'he'],
      ]),
      m('B', { he: 'כיסוי לשולחן' }, [
        ['en-1', 'en'],
        ['he-2', 'he'],
      ]),
      m('C', { he: 'בד על שולחן' }, [
        ['en-2', 'en'],
        ['he-1', 'he'],
      ]),
    ]);
    expect(w.get('B')).toEqual([{ kind: 'similar', other: 'C', lang: 'he', words: ['שולחן'] }]);
    expect(w.get('C')).toEqual([{ kind: 'similar', other: 'B', lang: 'he', words: ['שולחן'] }]);
    expect(w.has('A')).toBe(false);
  });

  it('three steps apart, or not linked at all: not compared', () => {
    const w = meaningWarnings([
      m('A', { en: 'A sample cover' }, [
        ['en-1', 'en'],
        ['he-1', 'he'],
      ]),
      m('B', { en: 'Other words' }, [
        ['en-1', 'en'],
        ['he-2', 'he'],
      ]),
      m('C', { en: 'Still other' }, [
        ['en-2', 'en'],
        ['he-2', 'he'],
      ]),
      m('D', { en: 'Another sample cover' }, [
        ['en-2', 'en'],
        ['he-3', 'he'],
      ]),
      m('E', { en: 'One more sample cover' }, [
        ['en-9', 'en'],
        ['he-9', 'he'],
      ]),
    ]);
    expect(w.size).toBe(0);
  });

  it('crowded, one language only, and the same two terms on two meanings', () => {
    const w = meaningWarnings([
      m('A', {}, [
        ['en-1', 'en'],
        ['en-2', 'en'],
        ['en-3', 'en'],
        ['he-1', 'he'],
      ]),
      m('B', {}, [['he-1', 'he']]),
      m('C', {}, [
        ['en-1', 'en'],
        ['he-1', 'he'],
      ]),
    ]);
    expect(w.get('A')).toEqual([
      { kind: 'samePair', other: 'C', termIds: ['en-1', 'he-1'] },
      { kind: 'crowded', lang: 'en', count: 3 },
    ]);
    expect(kinds(w, 'B')).toEqual(['oneLanguage']);
    expect(kinds(w, 'C')).toEqual(['samePair']);
  });

  it('a meaning with no terms has no warnings, and links nothing', () => {
    expect(meaningWarnings([m('A', { en: 'x' }, [])]).size).toBe(0);
  });
});
