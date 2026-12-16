import { emphasizeHint, hasBoldMarks, lettersKey } from '@myvocab/core';
import { linkOf, live, type DraftMeaning, type ResolveDraft } from './resolve-draft';

/**
 * The Resolve page's notes (D-288): what looks wrong in the meanings around a term, worked out from
 * the draft as it is now, so a note goes away once it is fixed.
 */
export type ResolveNote =
  /** Two meanings whose glosses in one language share a word: maybe one meaning twice. */
  | { kind: 'similar'; a: string; b: string; lang: string; words: string[] }
  /** A hint where its term isn't found (and no ** marks say which words to bold). */
  | { kind: 'hint'; key: string; termId: string; hint: string }
  /** A meaning with terms in one language only. */
  | { kind: 'oneLanguage'; key: string }
  /** Two terms of different languages together on two meanings. */
  | { kind: 'samePair'; a: string; b: string; termIds: [string, string] };

/** Short words that say nothing about a meaning. */
const STOP = new Set([
  'that',
  'this',
  'with',
  'from',
  'which',
  'when',
  'where',
  'what',
  'something',
  'someone',
  'somebody',
  'used',
  'very',
  'into',
  'your',
  'their',
  'have',
  'been',
  'being',
  'more',
  'than',
  'other',
]);
/** Hebrew letters a word can start with before the word itself: ו ה ב כ ל מ ש (D-175). */
const HEBREW_PREFIX = /^[\u05D5\u05D4\u05D1\u05DB\u05DC\u05DE\u05E9]{1,2}$/;

/** A gloss's words for comparing: no vowel marks; English without its plural "s". */
export function glossWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of lettersKey(text).split(/[^\p{L}]+/u)) {
    const latin = /^[a-z]+$/.test(raw);
    const word = latin && raw.length > 4 && /[^s]s$/.test(raw) ? raw.slice(0, -1) : raw;
    // English words need 4 letters ("the", "and" say nothing); Hebrew ones 3.
    if (word.length >= (latin ? 4 : 3) && !STOP.has(word)) out.add(word);
  }
  return out;
}

/**
 * The same word, or the same with one or two Hebrew prefix letters in front ("השולחן" is "שולחן"):
 * the shorter of the two, or null. Never by cutting letters off a word, which may be its own.
 */
export function sameWord(a: string, b: string): string | null {
  if (a === b) return a;
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return short.length >= 3 &&
    long.endsWith(short) &&
    HEBREW_PREFIX.test(long.slice(0, -short.length))
    ? short
    : null;
}

export function notesOf(d: ResolveDraft): ResolveNote[] {
  const meanings = live(d).filter((m) => m.links.length > 0);
  const notes: ResolveNote[] = [];
  const langOf = (termId: string) => d.terms[termId]?.lang ?? '';

  for (const [i, a] of meanings.entries()) {
    for (const b of meanings.slice(i + 1)) {
      for (const lang of Object.keys(a.glosses)) {
        const other = b.glosses[lang];
        if (!other) continue;
        const theirs = [...glossWords(other)];
        const words = [...glossWords(a.glosses[lang]!)].flatMap((w) => {
          const match = theirs.map((x) => sameWord(w, x)).find((x) => x !== null);
          return match ? [match] : [];
        });
        if (words.length > 0) {
          notes.push({ kind: 'similar', a: a.key, b: b.key, lang, words });
          break;
        }
      }
      const pair = samePair(a, b, langOf);
      if (pair) notes.push({ kind: 'samePair', a: a.key, b: b.key, termIds: pair });
    }
  }
  for (const m of meanings) {
    for (const l of m.links) {
      const text = d.terms[l.termId]?.text ?? '';
      for (const hint of l.hints) {
        if (hasBoldMarks(hint) || emphasizeHint(hint, text).some((p) => p.bold)) continue;
        notes.push({ kind: 'hint', key: m.key, termId: l.termId, hint });
      }
    }
    if (new Set(m.links.map((l) => langOf(l.termId))).size === 1) {
      notes.push({ kind: 'oneLanguage', key: m.key });
    }
  }
  return notes;
}

/** Two terms of different languages on both meanings, if there are. */
function samePair(
  a: DraftMeaning,
  b: DraftMeaning,
  langOf: (termId: string) => string,
): [string, string] | null {
  const both = a.links.map((l) => l.termId).filter((t) => linkOf(b, t));
  for (const x of both) {
    const y = both.find((t) => langOf(t) !== langOf(x));
    if (y) return [x, y];
  }
  return null;
}
