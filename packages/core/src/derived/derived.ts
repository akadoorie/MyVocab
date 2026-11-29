import type { LangCode } from '../lang/languages';
import { normalize } from '../text/normalize';
import { isPlayable } from '../card/strategies';
import { translationCount, type TermData } from '../term/types';

/**
 * Helpers for the derived data (PRD §11.2): facts about a term that are stored when the admin saves
 * it, so admin filters and search are index lookups instead of reading every term.
 */

export const GAP_KINDS = ['no_translation', 'no_explanation', 'not_playable', 'no_hints'] as const;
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
    if (!term.meanings.some((m) => m.explanations[lang] !== undefined)) {
      gaps.push({ kind: 'no_explanation', lang });
    }
    if (!isPlayable(term, lang)) gaps.push({ kind: 'not_playable', lang });
  }
  if (!term.meanings.some((m) => m.hints.length > 0)) gaps.push({ kind: 'no_hints', lang: '' });
  return gaps;
}

const WORD_SPLIT = /[\s\p{P}\p{S}]+/u;

/** The distinct normalized words of a text (PRD §11.1 `term_search_words`). */
export function searchWords(text: string): string[] {
  return [
    ...new Set(
      normalize(text)
        .split(WORD_SPLIT)
        .filter((w) => w.length > 0),
    ),
  ];
}
