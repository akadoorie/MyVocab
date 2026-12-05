/**
 * The term bolded in its hints without marks (D-175). A hint's own `**…**` marks win; without
 * them, the card's term is looked for in the hint and every place it appears is bold. The search
 * is forgiving within simple rules, so a miss is left plain and the admin adds marks:
 *
 * - whole words in order, ignoring case, Hebrew vowel marks and final-letter forms;
 * - English endings on each word (-s, -es, -ed, -ing, 's, y→ies/ied, make→making, stop→stopped);
 * - Hebrew one-letter prefixes (ו ה ב כ ל מ ש, up to four, as in וכשה) on the term's first word;
 * - the placeholders someone, somebody, something (and their 's) and one's match any one word.
 */
import { BOLD_MARK, parseEmphasis, type EmphasisPart } from './emphasis';

const WORD = /[\p{L}\p{M}\p{N}'’]+/gu;
const HEBREW_MARKS = /[֑-ׇ]/gu;
const FINAL_FORMS: Record<string, string> = { ך: 'כ', ם: 'מ', ן: 'נ', ף: 'פ', ץ: 'צ' };
const HEBREW_WORD = /^[א-ת]+$/u;
const HEBREW_PREFIXES = /^[ובכלמשה]{1,4}$/u;
const LATIN_WORD = /^[a-z]+$/u;
const PLACEHOLDERS = new Set([
  'someone',
  'somebody',
  'something',
  "someone's",
  "somebody's",
  "something's",
  "one's",
]);

type Word = { key: string; start: number; end: number };

/** The comparison form of a word: lower case, plain apostrophe, no vowel marks, no final forms. */
function keyOf(word: string): string {
  return word
    .normalize('NFC')
    .toLowerCase()
    .replace(/’/gu, "'")
    .replace(HEBREW_MARKS, '')
    .replace(/[ךםןףץ]/gu, (c) => FINAL_FORMS[c] ?? c)
    .replace(/^'+|'+$/gu, '');
}

function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(WORD)) {
    const key = keyOf(m[0]);
    if (key) out.push({ key, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const VOWEL = /[aeiou]/u;

/** The forms of an English word the search accepts. */
function englishForms(w: string): Set<string> {
  const forms = new Set([w, `${w}s`, `${w}es`, `${w}ed`, `${w}d`, `${w}ing`, `${w}'s`, `${w}'`]);
  const last = w.at(-1) ?? '';
  const before = w.at(-2) ?? '';
  if (last === 'y' && before && !VOWEL.test(before)) {
    forms.add(`${w.slice(0, -1)}ies`);
    forms.add(`${w.slice(0, -1)}ied`);
  }
  if (last === 'e') forms.add(`${w.slice(0, -1)}ing`);
  // stop → stopped, stopping: one vowel before a final consonant.
  if (last && !VOWEL.test(last) && !'wxy'.includes(last) && VOWEL.test(before)) {
    forms.add(`${w}${last}ed`);
    forms.add(`${w}${last}ing`);
  }
  return forms;
}

type Matcher = (key: string) => boolean;

function matcherFor(termWord: string, first: boolean): Matcher {
  if (PLACEHOLDERS.has(termWord)) return () => true;
  if (LATIN_WORD.test(termWord)) {
    const forms = englishForms(termWord);
    return (key) => forms.has(key);
  }
  if (first && HEBREW_WORD.test(termWord)) {
    return (key) =>
      key === termWord ||
      (key.length > termWord.length &&
        key.endsWith(termWord) &&
        HEBREW_PREFIXES.test(key.slice(0, key.length - termWord.length)));
  }
  return (key) => key === termWord;
}

/** Where the term appears in the text: [start, end) ranges, in order, not overlapping. */
export function findTerm(text: string, term: string): Array<[number, number]> {
  const termWords = wordsOf(term).map((w) => w.key);
  // A term of placeholders only would match anything.
  if (termWords.length === 0 || termWords.every((w) => PLACEHOLDERS.has(w))) return [];
  const matchers = termWords.map((w, i) => matcherFor(w, i === 0));
  const words = wordsOf(text);
  const found: Array<[number, number]> = [];
  for (let i = 0; i + matchers.length <= words.length; i++) {
    if (matchers.every((match, j) => match(words[i + j]!.key))) {
      found.push([words[i]!.start, words[i + matchers.length - 1]!.end]);
      i += matchers.length - 1;
    }
  }
  return found;
}

/** Whether a hint has its own `**` marks (they decide what is bold, D-143). */
export function hasBoldMarks(hint: string): boolean {
  return hint.includes(BOLD_MARK);
}

/** A hint in plain and bold parts: its own marks when it has any, otherwise the term in it. */
export function emphasizeHint(hint: string, term: string): EmphasisPart[] {
  if (hasBoldMarks(hint)) return parseEmphasis(hint);
  const parts: EmphasisPart[] = [];
  let at = 0;
  for (const [start, end] of findTerm(hint, term)) {
    if (start > at) parts.push({ text: hint.slice(at, start), bold: false });
    parts.push({ text: hint.slice(start, end), bold: true });
    at = end;
  }
  if (at < hint.length) parts.push({ text: hint.slice(at), bold: false });
  return parts;
}
