import type { LangCode } from '../lang/languages';

/**
 * The meaning model (PRD §8.1, D-133). A **term** is a word, an expression or an idiom in one
 * language. A **meaning** ties together the terms of every language that mean the same thing; terms on
 * the same meaning are each other's translations (other language) or exact synonyms (same language).
 */

/** Another term on a meaning, as a term sees it (its translations and exact synonyms). */
export type MeaningTerm = {
  termId: string;
  lang: LangCode;
  text: string;
};

/** One of a term's meanings, with what belongs to the term in that meaning. */
export type TermMeaning = {
  meaningId: string;
  /** The meaning described in a language (optional, one per language). */
  explanations: Record<LangCode, string>;
  /**
   * The other terms on this meaning (never the term itself, never terms in Trash), in their order
   * within the meaning per language (`position_in_meaning`).
   */
  terms: MeaningTerm[];
  /** Usage examples of the term in this meaning, in the term's language. */
  hints: string[];
  /** Close words that are not terms, in the term's language. */
  otherSynonyms: string[];
};

/** A term as the card builder sees it: its own fields and its meanings, in order. */
export type TermData = {
  id: string;
  lang: LangCode;
  text: string;
  /** Word-for-word translation per other language. */
  literal: Record<LangCode, string[]>;
  /** Languages where the literal translation is the same as the translation. */
  literalSameAsTranslation: LangCode[];
  meanings: TermMeaning[];
};

/** The translations of a term into a language, on one meaning. */
export function translationsIn(meaning: TermMeaning, lang: LangCode): string[] {
  return meaning.terms.filter((t) => t.lang === lang).map((t) => t.text);
}

/** How many translations a term has in a language, over all its meanings. */
export function translationCount(term: TermData, lang: LangCode): number {
  return term.meanings.reduce((n, m) => n + translationsIn(m, lang).length, 0);
}
