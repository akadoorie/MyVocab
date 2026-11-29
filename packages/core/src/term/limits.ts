/** Length and size limits for terms and meanings (PRD §8.1, §14.4). */
export const TERM_LIMITS = {
  textMax: 200,
  /** Meanings per term. */
  meaningsMax: 10,
  /** Terms of one language on one meaning (its translations or exact synonyms in that language). */
  termsPerLanguageMax: 10,
  explanationMax: 500,
  literal: { entryMax: 200, maxEntries: 5 },
  hints: { entryMax: 500, maxEntries: 20 },
  otherSynonyms: { entryMax: 100, maxEntries: 20 },
} as const;

/** The list fields and their limits. */
export type TermListName = 'literal' | 'hints' | 'otherSynonyms';

/** Separates list entries in a CSV cell, so it can't appear inside an entry (PRD §8.3). */
export const LIST_SEPARATOR = '|';
