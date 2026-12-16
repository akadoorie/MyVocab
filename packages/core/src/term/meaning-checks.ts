import { lettersKey } from '../text/normalize';

/**
 * What looks wrong in meanings (D-288, D-289): the Meanings list's warnings and the Resolve page's
 * notes, worked out the same way. Each is a reason to look, never a rule: nothing is refused.
 */

/** A meaning as the checks see it: its glosses and its terms (live ones). */
export type CheckedMeaning = {
  id: string;
  glosses: Readonly<Record<string, string>>;
  terms: readonly { termId: string; lang: string }[];
};

export type MeaningWarning =
  /** Its glosses in a language share a word with a meaning near it: maybe one meaning twice. */
  | { kind: 'similar'; other: string; lang: string; words: string[] }
  /** Three or more terms in one language: maybe two meanings mixed up. */
  | { kind: 'crowded'; lang: string; count: number }
  /** Terms in one language only: nothing ties it to another language. */
  | { kind: 'oneLanguage' }
  /** Two terms of different languages together on it and on another meaning. */
  | { kind: 'samePair'; other: string; termIds: [string, string] };

/** The most steps (meanings sharing a term) between two meanings whose glosses are compared. */
export const SIMILAR_MAX_STEPS = 2;
/** From this many terms in one language, a meaning is "crowded". */
export const CROWDED_MIN = 3;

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
const HEBREW_PREFIX = /^[והבכלמש]{1,2}$/;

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

/** The words two glosses share, and the first language where they share any. */
function sharedWords(
  a: CheckedMeaning,
  b: CheckedMeaning,
): { lang: string; words: string[] } | null {
  for (const [lang, text] of Object.entries(a.glosses)) {
    const other = b.glosses[lang];
    if (!other) continue;
    const theirs = [...glossWords(other)];
    const words = [...glossWords(text)].flatMap((w) => {
      const match = theirs.map((x) => sameWord(w, x)).find((x) => x !== null);
      return match ? [match] : [];
    });
    if (words.length > 0) return { lang, words };
  }
  return null;
}

/**
 * Each meaning's warnings, by id (only those with any). Glosses are compared only between meanings
 * at most SIMILAR_MAX_STEPS apart: compared with every other meaning, most share some word.
 */
export function meaningWarnings(
  meanings: readonly CheckedMeaning[],
): Map<string, MeaningWarning[]> {
  const live = meanings.filter((m) => m.terms.length > 0);
  const byId = new Map(live.map((m) => [m.id, m]));
  const byTerm = new Map<string, string[]>();
  for (const m of live)
    for (const t of m.terms) byTerm.set(t.termId, [...(byTerm.get(t.termId) ?? []), m.id]);
  const langOf = new Map(live.flatMap((m) => m.terms.map((t) => [t.termId, t.lang] as const)));

  /** The meanings at most `steps` away, each with its distance. */
  const near = (start: string, steps: number) => {
    const seen = new Map([[start, 0]]);
    let frontier = [start];
    for (let step = 1; step <= steps; step++) {
      const next: string[] = [];
      for (const id of frontier)
        for (const t of byId.get(id)!.terms)
          for (const other of byTerm.get(t.termId) ?? [])
            if (!seen.has(other)) {
              seen.set(other, step);
              next.push(other);
            }
      frontier = next;
    }
    seen.delete(start);
    return seen;
  };

  const out = new Map<string, MeaningWarning[]>();
  const add = (id: string, w: MeaningWarning) => out.set(id, [...(out.get(id) ?? []), w]);
  for (const m of live) {
    for (const [otherId, steps] of near(m.id, SIMILAR_MAX_STEPS)) {
      const other = byId.get(otherId)!;
      const shared = sharedWords(m, other);
      if (shared) add(m.id, { kind: 'similar', other: otherId, ...shared });
      // Sharing two terms is one step.
      if (steps === 1) {
        const pair = samePair(m, other, langOf);
        if (pair) add(m.id, { kind: 'samePair', other: otherId, termIds: pair });
      }
    }
    const counts = new Map<string, number>();
    for (const t of m.terms) counts.set(t.lang, (counts.get(t.lang) ?? 0) + 1);
    for (const [lang, count] of counts)
      if (count >= CROWDED_MIN) add(m.id, { kind: 'crowded', lang, count });
    if (counts.size === 1) add(m.id, { kind: 'oneLanguage' });
  }
  return out;
}

/** Two terms of different languages on both meanings, if there are. */
function samePair(
  a: CheckedMeaning,
  b: CheckedMeaning,
  langOf: ReadonlyMap<string, string>,
): [string, string] | null {
  const both = a.terms.map((t) => t.termId).filter((id) => b.terms.some((t) => t.termId === id));
  for (const x of both) {
    const y = both.find((t) => langOf.get(t) !== langOf.get(x));
    if (y) return [x, y];
  }
  return null;
}
