import { describe, expect, it } from 'vitest';
import {
  commonGlossWords,
  glossWords,
  meaningWarnings,
  sameWord,
  type CheckedMeaning,
  type FoundWarning,
} from './meaning-checks';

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
/** The warnings without their review fields. */
const bare = (list: FoundWarning[] | undefined) =>
  list?.map(({ key: _k, fingerprint: _f, reviewed: _r, ...w }) => w);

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
    expect(bare(w.get('B'))).toEqual([
      { kind: 'similar', other: 'C', lang: 'he', words: ['שולחן'] },
    ]);
    expect(bare(w.get('C'))).toEqual([
      { kind: 'similar', other: 'B', lang: 'he', words: ['שולחן'] },
    ]);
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
    expect(bare(w.get('A'))).toEqual([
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

describe('fewer false alarms, and "Reviewed" (D-290)', () => {
  // Two meanings of one pair of terms ("mouse"/"עכבר": the animal and the device).
  const pair = (a: Record<string, string>, b: Record<string, string>) => [
    m('A', a, [
      ['en-1', 'en'],
      ['he-1', 'he'],
    ]),
    m('B', b, [
      ['en-1', 'en'],
      ['he-1', 'he'],
    ]),
  ];

  it('a word in 4 glosses of a language or more is common, also with a Hebrew prefix', () => {
    const common = commonGlossWords([
      { he: 'דוגמה קטנה', en: 'small sample' },
      { he: 'עוד דוגמה' },
      { he: 'הדוגמה השלישית' },
      { he: 'ודוגמה רביעית', en: 'small' },
      { he: 'מכשיר' },
    ]);
    expect([...common.get('he')!]).toEqual(['דוגמה']);
    // "כשיר"/"שיר" (מכשיר without a "prefix") aren't words of any gloss: not counted.
    expect(common.get('en')!.size).toBe(0);
  });

  it('sharing only a common word is no warning', () => {
    const meanings = pair({ he: 'מכרסם דוגמה' }, { he: 'מכשיר דוגמה להזזה' });
    expect(kinds(meaningWarnings(meanings), 'A')).toEqual(['similar', 'samePair']);
    const common = new Map([['he', new Set(['דוגמה'])]]);
    expect(kinds(meaningWarnings(meanings, { common }), 'A')).toEqual(['samePair']);
  });

  it('the same pair on two meanings: a warning only while a gloss is missing to tell them apart', () => {
    expect(kinds(meaningWarnings(pair({ en: 'rodent' }, { en: 'device' })), 'A')).toEqual([
      'samePair',
    ]);
    const told = pair({ en: 'rodent', he: 'מכרסם' }, { en: 'device', he: 'מכשיר' });
    expect(meaningWarnings(told).size).toBe(0);
  });

  it('one key from either meaning of a pair; marked "Reviewed" until what it was found from changes', () => {
    const before = meaningWarnings(pair({ en: 'rodent' }, {}));
    const [a] = before.get('A')!;
    const [b] = before.get('B')!;
    expect(a!.key).toBe('samePair:A:B');
    expect(b!.key).toBe(a!.key);
    expect(b!.fingerprint).toBe(a!.fingerprint);
    expect(a!.reviewed).toBe(false);

    const reviewed = new Map([[a!.key, a!.fingerprint]]);
    expect(meaningWarnings(pair({ en: 'rodent' }, {}), { reviewed }).get('A')![0]!.reviewed).toBe(
      true,
    );
    // A gloss changed: the warning shows again.
    const changed = meaningWarnings(pair({ en: 'a rodent' }, {}), { reviewed });
    expect(changed.get('A')![0]!.reviewed).toBe(false);
  });

  it('crowded and one language: keyed by meaning (and language), changed by their terms', () => {
    const one = meaningWarnings([m('A', {}, [['he-1', 'he']])]).get('A')![0]!;
    expect(one.key).toBe('oneLanguage:A');
    const more = meaningWarnings([
      m('A', { he: 'גלוס' }, [
        ['he-1', 'he'],
        ['he-2', 'he'],
      ]),
    ]).get('A')![0]!;
    expect(more.fingerprint).not.toBe(one.fingerprint);
    const crowded = meaningWarnings([
      m('A', {}, [
        ['en-1', 'en'],
        ['en-2', 'en'],
        ['en-3', 'en'],
        ['he-1', 'he'],
      ]),
    ]).get('A')![0]!;
    expect(crowded.key).toBe('crowded:A:en');
  });
});
