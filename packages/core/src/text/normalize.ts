/**
 * Text helpers (PRD §8.2).
 *
 * - `cleanText`: the stored/display form: NFC, trimmed, internal whitespace collapsed.
 * - `normalize`: the identity key, used for uniqueness and merges (never shown). It keeps Hebrew
 *   and Arabic vowel marks, so words with the same letters but different vowels are different
 *   terms (D-269).
 * - `lettersKey`: the same without any vowel marks, for search, A–Z order and the rule that one set
 *   of letters is either one term without vowels or only terms with vowels (D-269).
 */

const WHITESPACE = /\s+/gu;
/**
 * Hebrew marks that don't change the word, removed from both keys: cantillation (U+0591–U+05AF),
 * meteg (U+05BD), maqaf, paseq, sof pasuq and nun hafukha (U+05BE, U+05C0, U+05C3, U+05C6), and the
 * upper and lower dots (U+05C4–U+05C5).
 */
const HEBREW_OTHER_MARKS = /[\u0591-\u05AF\u05BD\u05BE\u05C0\u05C3-\u05C6]/gu;
/** Hebrew vowel marks: the niqqud and dagesh, rafe, the shin and sin dots, qamats qatan. */
const HEBREW_VOWELS = /[\u05B0-\u05BC\u05BF\u05C1\u05C2\u05C7]/gu;
/** Arabic Quranic marks (small high signs), removed from both keys (D-027). */
const ARABIC_OTHER_MARKS =
  /[\u0610-\u061A\u0653-\u065F\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/gu;
/** Arabic vowel marks: the harakat (U+064B–U+0652) and the superscript alef (U+0670). */
const ARABIC_VOWELS = /[\u064B-\u0652\u0670]/gu;
/** The Arabic tatweel (U+0640), a stretching stroke inside words, removed from both keys. */
const ARABIC_TATWEEL = /\u0640/gu;
const LEADING_PUNCTUATION = /^[\p{P}\p{S}\s]+/u;
const TRAILING_PUNCTUATION = /[\p{P}\p{S}\s]+$/u;

export function cleanText(value: string): string {
  return value.normalize('NFC').replace(WHITESPACE, ' ').trim();
}

/** Lower case, without the marks that never change a word and the punctuation at either end. */
function keyBase(value: string): string {
  return cleanText(value)
    .toLowerCase()
    .replace(HEBREW_OTHER_MARKS, '')
    .replace(ARABIC_OTHER_MARKS, '')
    .replace(ARABIC_TATWEEL, '');
}

function trimPunctuation(value: string): string {
  return value.replace(LEADING_PUNCTUATION, '').replace(TRAILING_PUNCTUATION, '');
}

/**
 * The identity key of a text: two texts with the same key are the same term. Vowel marks count;
 * NFC puts them in one order, so the order they were typed in doesn't matter.
 */
export function normalize(value: string): string {
  return trimPunctuation(keyBase(value));
}

/** The key without vowel marks: the letters alone (search, A–Z order, the same-letters rule). */
export function lettersKey(value: string): string {
  return trimPunctuation(keyBase(value).replace(HEBREW_VOWELS, '').replace(ARABIC_VOWELS, ''));
}

/** True when a text has Hebrew or Arabic vowel marks (any of them: partial vowels count). */
export function hasVowels(value: string): boolean {
  return normalize(value) !== lettersKey(value);
}
