import { describe, expect, it } from 'vitest';
import { LANGS, makeIdiom, makeTerm, meaning } from '../test-fixtures';
import { isUuid, sameLettersNeed, termIdentityKey, termLettersKey } from './identity';
import { TERM_LIMITS } from './limits';
import { translationCount, translationsIn } from './types';
import {
  mixedScriptWarnings,
  termIssues,
  validateGlosses,
  validateTermFields,
  validateTermMeaningLists,
} from './validate';

const ctx = { languages: LANGS };
const codes = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('identity', () => {
  it('matches the same language and normalized text', () => {
    expect(termIdentityKey('en', '  Swift ')).toBe(termIdentityKey('en', 'swift'));
    expect(termIdentityKey('en', 'swift')).not.toBe(termIdentityKey('he', 'swift'));
  });

  it('recognizes canonical UUIDs only', () => {
    expect(isUuid('3f6c2a9e-41b7-4c0e-9a51-0d2e7f8b1c44')).toBe(true);
    expect(isUuid('3F6C2A9E-41B7-4C0E-9A51-0D2E7F8B1C44')).toBe(false);
    expect(isUuid('blue-moon')).toBe(false);
  });
});

describe('translations', () => {
  it('lists and counts a language across meanings', () => {
    expect(translationsIn(makeTerm().meanings[0]!, 'he')).toEqual(['תאריך']);
    expect(translationCount(makeTerm(), 'he')).toBe(3);
    expect(translationCount(makeTerm(), 'ar')).toBe(0);
  });
});

describe('validateTermFields', () => {
  it('cleans text and literal translations', () => {
    const { value, errors } = validateTermFields(
      { lang: ' EN ', text: '  Once  in a blue moon ', literal: { he: [' פעם בירח כחול ', ''] } },
      ctx,
    );
    expect(errors).toEqual([]);
    expect(value).toEqual({
      lang: 'en',
      text: 'Once in a blue moon',
      literal: { he: ['פעם בירח כחול'] },
      literalSameAsTranslation: [],
    });
  });

  it('refuses empty or too long text and unknown languages', () => {
    expect(codes(validateTermFields({ lang: 'en', text: '  ' }, ctx).errors)).toEqual(['REQUIRED']);
    expect(codes(validateTermFields({ lang: 'en', text: 'x'.repeat(201) }, ctx).errors)).toEqual([
      'TOO_LONG',
    ]);
    expect(codes(validateTermFields({ lang: 'xx', text: 'a' }, ctx).errors)).toEqual([
      'UNKNOWN_LANGUAGE',
    ]);
  });

  it('refuses literal translations into the own language or unknown languages', () => {
    const { errors } = validateTermFields(
      {
        lang: 'en',
        text: 'a',
        literal: { en: ['a'], zz: ['b'] },
        literalSameAsTranslation: ['en'],
      },
      ctx,
    );
    expect(codes(errors)).toEqual(['SAME_LANGUAGE', 'UNKNOWN_LANGUAGE', 'SAME_LANGUAGE']);
  });

  it('keeps "same as the translation" and refuses it next to a literal list', () => {
    expect(
      validateTermFields({ lang: 'en', text: 'a', literalSameAsTranslation: ['he', 'he'] }, ctx)
        .value.literalSameAsTranslation,
    ).toEqual(['he']);
    const { errors } = validateTermFields(
      { lang: 'en', text: 'a', literal: { he: ['x'] }, literalSameAsTranslation: ['he'] },
      ctx,
    );
    expect(codes(errors)).toEqual(['SAME_AS_TRANSLATION']);
  });

  it('applies list limits: length, separator, duplicates, count', () => {
    const many = Array.from({ length: TERM_LIMITS.literal.maxEntries + 1 }, (_, i) => `x${i}`);
    const { errors } = validateTermFields(
      { lang: 'en', text: 'a', literal: { he: ['y'.repeat(201), 'a|b', 'dup', 'DUP'], ar: many } },
      ctx,
    );
    expect(codes(errors)).toEqual(['TOO_LONG', 'INVALID_CHARACTER', 'DUPLICATE', 'TOO_MANY']);
  });
});

describe('validateGlosses and lists', () => {
  it('sets texts, removes empty ones, refuses unknown languages and long texts', () => {
    const r = validateGlosses({ en: ' Very  rarely ', he: null, ar: '', zz: 'x' }, ctx);
    expect(r.set).toEqual({ en: 'Very rarely' });
    expect(r.remove).toEqual(['he', 'ar']);
    expect(codes(r.errors)).toEqual(['UNKNOWN_LANGUAGE']);
    expect(codes(validateGlosses({ en: 'x'.repeat(501) }, ctx).errors)).toEqual(['TOO_LONG']);
  });

  it('cleans hints and other synonyms', () => {
    const r = validateTermMeaningLists({ hints: [' a ', ''], otherSynonyms: ['b', 'B'] });
    expect(r.value.hints).toEqual(['a']);
    expect(codes(r.errors)).toEqual(['DUPLICATE']);
  });

  it('refuses hints whose ** bold marks are not in pairs (D-143)', () => {
    const ok = validateTermMeaningLists({ hints: ['I see him **once in a blue moon**.'] });
    expect(ok.errors).toEqual([]);
    const bad = validateTermMeaningLists({ hints: ['fine', '**unclosed'] });
    expect(bad.errors).toEqual([
      expect.objectContaining({ path: 'hints[1]', code: 'BOLD_UNPAIRED' }),
    ]);
    // Other synonyms stay plain text: the marks mean nothing there.
    expect(validateTermMeaningLists({ otherSynonyms: ['a ** b'] }).errors).toEqual([]);
  });
});

describe('termIssues', () => {
  const issues = (term = makeTerm()) =>
    termIssues(term, { ...ctx, activeCodes: ['en', 'he', 'ar'] });

  it('warns about directions that are not playable', () => {
    expect(
      issues()
        .warnings.filter((w) => w.code === 'NOT_PLAYABLE')
        .map((w) => w.path),
    ).toEqual(['translations.ar']);
    const noGloss = makeIdiom({
      meanings: [meaning({ terms: [{ termId: 'x', lang: 'he', text: 'א' }] })],
    });
    expect(issues(noGloss).warnings.map((w) => w.path)).toContain('glosses.en');
  });

  it('warns about a meaning with nothing in another language', () => {
    const term = makeTerm({ meanings: [meaning({ glosses: { en: 'only English' } })] });
    expect(codes(issues(term).warnings)).toContain('EMPTY_MEANING');
  });

  it('needs exactly one translation for "same as the translation"', () => {
    expect(
      codes(issues(makeIdiom({ literal: {}, literalSameAsTranslation: ['he'] })).errors),
    ).toEqual([]);
    expect(codes(issues(makeTerm({ literalSameAsTranslation: ['he'] })).errors)).toEqual([
      'SAME_AS_TRANSLATION',
    ]);
    expect(issues(makeTerm({ literalSameAsTranslation: ['ar'] })).errors[0]?.message).toMatch(
      /needs a translation/,
    );
  });

  it('limits meanings per term and terms per language on a meaning', () => {
    const tooMany = makeTerm({
      meanings: Array.from({ length: TERM_LIMITS.meaningsMax + 1 }, (_, i) =>
        meaning({ meaningId: `m${i}`, terms: [{ termId: `t${i}`, lang: 'he', text: `ת${i}` }] }),
      ),
    });
    expect(codes(issues(tooMany).errors)).toContain('TOO_MANY');
    const crowded = makeTerm({
      meanings: [
        meaning({
          terms: Array.from({ length: TERM_LIMITS.termsPerLanguageMax }, (_, i) => ({
            termId: `e${i}`,
            lang: 'en',
            text: `syn${i}`,
          })),
        }),
      ],
    });
    expect(issues(crowded).errors.map((e) => e.path)).toEqual(['meanings[0].terms.en']);
  });

  it('finds letters from another alphabet in every part of the term', () => {
    const term = makeIdiom({
      text: 'Once in a blue מoon',
      literal: { he: ['פעם בירח כחוl'] },
      meanings: [
        meaning({
          glosses: { he: 'לעיתים רחוקות מאוד x' },
          hints: ['We eat out once in a בlue moon'],
          otherSynonyms: ['rareלy'],
        }),
      ],
    });
    expect(mixedScriptWarnings(term, LANGS).map((w) => w.path)).toEqual([
      'text',
      'literal.he[0]',
      'meanings[0].glosses.he',
      'meanings[0].hints[0]',
      'meanings[0].otherSynonyms[0]',
    ]);
    expect(mixedScriptWarnings(makeIdiom(), { ...LANGS, en: undefined as never })).toEqual([]);
  });
});

describe('sameLettersNeed (D-269)', () => {
  // Made-up letters only.
  it('one set of letters: one term without vowels, or only terms with vowels', () => {
    expect(sameLettersNeed('קלמ', [])).toBeNull();
    expect(sameLettersNeed('קַלָּמ', [{ text: 'קֶלֶמ' }])).toBeNull();
    expect(sameLettersNeed('קלמ', [{ text: 'קֶלֶמ' }])).toBe('vowels-here');
    expect(sameLettersNeed('קַלָּמ', [{ text: 'קלמ' }])).toBe('vowels-there');
    expect(termLettersKey('he', 'קֶלֶמ')).toBe(termLettersKey('he', 'קלמ'));
    expect(termIdentityKey('he', 'קֶלֶמ')).not.toBe(termIdentityKey('he', 'קלמ'));
  });
});
