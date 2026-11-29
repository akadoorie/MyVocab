// Shared, synthetic test data for packages/core tests (not exported from the package).
import { toLanguageMap, type LanguageMap } from './lang/languages';
import type { TermData, TermMeaning } from './term/types';

export const LANGS: LanguageMap = toLanguageMap([
  { code: 'en', dir: 'ltr', script: 'Latn' },
  { code: 'he', dir: 'rtl', script: 'Hebr' },
  { code: 'ar', dir: 'rtl', script: 'Arab' },
]);

export function meaning(overrides: Partial<TermMeaning> = {}): TermMeaning {
  return {
    meaningId: 'm-1',
    explanations: {},
    terms: [],
    hints: [],
    otherSynonyms: [],
    ...overrides,
  };
}

/** "Date": three meanings, each with one Hebrew translation; English explanations on two. */
export function makeTerm(overrides: Partial<TermData> = {}): TermData {
  return {
    id: 't-date',
    lang: 'en',
    text: 'Date',
    literal: {},
    literalSameAsTranslation: [],
    meanings: [
      meaning({
        meaningId: 'm-day',
        explanations: { en: 'A particular day of the month or year' },
        terms: [{ termId: 't-1', lang: 'he', text: 'תאריך' }],
        hints: ['What is the date today?'],
      }),
      meaning({
        meaningId: 'm-romantic',
        terms: [{ termId: 't-2', lang: 'he', text: 'פגישה' }],
      }),
      meaning({
        meaningId: 'm-fruit',
        explanations: { en: 'The sweet brown fruit of the date palm' },
        terms: [{ termId: 't-3', lang: 'he', text: 'תמר' }],
        hints: ['Dates grow on palm trees.'],
      }),
    ],
    ...overrides,
  };
}

/** "Once in a blue moon": one meaning, a Hebrew translation and explanations in both languages. */
export function makeIdiom(overrides: Partial<TermData> = {}): TermData {
  return {
    id: 't-blue-moon',
    lang: 'en',
    text: 'Once in a blue moon',
    literal: { he: ['פעם בירח כחול'] },
    literalSameAsTranslation: [],
    meanings: [
      meaning({
        meaningId: 'm-rarely',
        explanations: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
        terms: [{ termId: 't-he-idiom', lang: 'he', text: 'אחת ליובל' }],
        hints: ['We only eat out once in a blue moon.'],
      }),
    ],
    ...overrides,
  };
}
