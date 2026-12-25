import type { LangCode } from '../lang/languages';
import { lettersKey } from '../text/normalize';
import { strategyFor } from '../card/strategies';
import type { TermData } from '../term/types';

/**
 * Helpers for the derived data (PRD §11.2): facts about a term that are stored when the admin saves
 * it, so admin filters, counts and search are index lookups instead of reading every term.
 */

/**
 * How many of the term's meanings show on none of its cards (D-301, the Dashboard's "Unused data"):
 * in no language does the card back have something for them (core strategies: a gloss, or for
 * another language a translation). `langs`: every known language, as for the ready cards.
 */
export function unusedMeanings(term: TermData, langs: readonly LangCode[]): number {
  return term.meanings.filter((m) =>
    langs.every((target) => strategyFor(term.lang, target).meaning(term, m, target) === null),
  ).length;
}

const WORD_SPLIT = /[\s\p{P}\p{S}]+/u;

/**
 * The distinct words of a text without vowel marks (PRD §11.1 `term_search_words`): a search
 * finds a term whatever its vowels (D-269).
 */
export function searchWords(text: string): string[] {
  return [
    ...new Set(
      lettersKey(text)
        .split(WORD_SPLIT)
        .filter((w) => w.length > 0),
    ),
  ];
}
