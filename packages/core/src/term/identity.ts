import type { LangCode } from '../lang/languages';
import { hasVowels, lettersKey, normalize } from '../text/normalize';

/**
 * The identity of a term: same language + normalized text (PRD §8.2, §11.1 `ux_terms_identity`).
 * Used for uniqueness checks and CSV merges.
 */
export function termIdentityKey(lang: LangCode, text: string): string {
  return `${lang}${String.fromCharCode(0)}${normalize(text)}`;
}

/** The letters of a term: same language + text without vowel marks (D-269). */
export function termLettersKey(lang: LangCode, text: string): string {
  return `${lang}${String.fromCharCode(0)}${lettersKey(text)}`;
}

/**
 * What the same-letters rule asks for (D-269): one set of letters in a language is either one term
 * without vowels or only terms with vowels. `others` are the other terms with the same letters (not
 * the same identity, which is the same term). `vowels-here`: this text needs vowels;
 * `vowels-there`: a term among `others` needs vowels first. Null when the text may be added.
 */
export type SameLettersNeed = 'vowels-here' | 'vowels-there';

export function sameLettersNeed(
  text: string,
  others: readonly { text: string }[],
): SameLettersNeed | null {
  if (others.length === 0) return null;
  if (!hasVowels(text)) return 'vowels-here';
  return others.some((o) => !hasVowels(o.text)) ? 'vowels-there' : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** True for a canonical (lowercase) UUID, the id format of terms and meanings. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
