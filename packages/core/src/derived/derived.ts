import type { LangCode } from '../lang/languages';
import { lettersKey } from '../text/normalize';
import { isPlayable } from '../card/strategies';
import { translationCount, type TermData } from '../term/types';

/**
 * Helpers for the derived data (PRD §11.2): facts about a term that are stored when the admin saves
 * it, so admin filters and search are index lookups instead of reading every term.
 */

export const GAP_KINDS = ['no_translation', 'no_gloss', 'not_playable', 'no_hints'] as const;
export type GapKind = (typeof GAP_KINDS)[number];

/** A gap row: what the term lacks, in which language ('' for `no_hints`). */
export type TermGap = { kind: GapKind; lang: LangCode };

/**
 * What a term lacks, for the admin filters. `langs`: every known language (inactive ones too, so
 * their content can be prepared, D-027).
 */
export function termGaps(term: TermData, langs: readonly LangCode[]): TermGap[] {
  const gaps: TermGap[] = [];
  for (const lang of langs) {
    if (lang !== term.lang && translationCount(term, lang) === 0) {
      gaps.push({ kind: 'no_translation', lang });
    }
    if (!term.meanings.some((m) => m.glosses[lang] !== undefined)) {
      gaps.push({ kind: 'no_gloss', lang });
    }
    if (!isPlayable(term, lang)) gaps.push({ kind: 'not_playable', lang });
  }
  if (!term.meanings.some((m) => m.hints.length > 0)) gaps.push({ kind: 'no_hints', lang: '' });
  return gaps;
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
