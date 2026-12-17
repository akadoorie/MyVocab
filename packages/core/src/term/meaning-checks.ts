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
  /**
   * Two terms of different languages together on it and on another meaning, where a gloss is
   * missing to tell the two apart on the card's back.
   */
  | { kind: 'samePair'; other: string; termIds: [string, string] };

/**
 * A warning found, with what marks it "Reviewed" (D-290): its key (the same on both meanings of a
 * pair) and a fingerprint of what it was found from. A mark holds while the fingerprint is the same:
 * when those glosses or terms change, the warning shows again.
 */
export type FoundWarning = MeaningWarning & { key: string; fingerprint: string; reviewed: boolean };

export type WarningContext = {
  /** By language, gloss words too common to tell meanings apart (see commonGlossWords). */
  common?: ReadonlyMap<string, ReadonlySet<string>>;
  /** The warnings marked "Reviewed": by key, the fingerprint they were marked with. */
  reviewed?: ReadonlyMap<string, string>;
};

/** The most steps (meanings sharing a term) between two meanings whose glosses are compared. */
export const SIMILAR_MAX_STEPS = 2;
/** From this many terms in one language, a meaning is "crowded". */
export const CROWDED_MIN = 3;
/** A word in this many glosses of a language or more is common: it doesn't count as shared. */
export const COMMON_MIN = 4;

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

/**
 * By language, the words in COMMON_MIN glosses or more ("small", "device", "קטן"): they say what
 * kind of thing it is, not which, so sharing one says little (D-290). A Hebrew word counts with its
 * prefixes ("השולחן" counts for "שולחן").
 */
export function commonGlossWords(
  glosses: Iterable<Readonly<Record<string, string>>>,
): Map<string, Set<string>> {
  const words: [string, Set<string>][] = [];
  const known = new Map<string, Set<string>>();
  for (const byLang of glosses)
    for (const [lang, text] of Object.entries(byLang)) {
      const w = glossWords(text);
      words.push([lang, w]);
      known.set(lang, new Set([...(known.get(lang) ?? []), ...w]));
    }
  const counts = new Map<string, Map<string, number>>();
  for (const [lang, w] of words) {
    // With its prefixes off too, where that is a word of its own in some gloss ("השולחן" is also
    // "שולחן"; "מכשיר" isn't "שיר" unless a gloss says "שיר").
    const forms = new Set(w);
    for (const word of w)
      for (const cut of [1, 2]) {
        const rest = word.slice(cut);
        if (
          rest.length >= 3 &&
          HEBREW_PREFIX.test(word.slice(0, cut)) &&
          known.get(lang)!.has(rest)
        )
          forms.add(rest);
      }
    const c = counts.get(lang) ?? new Map<string, number>();
    for (const f of forms) c.set(f, (c.get(f) ?? 0) + 1);
    counts.set(lang, c);
  }
  return new Map(
    [...counts].map(([lang, c]) => [
      lang,
      new Set([...c].filter(([, n]) => n >= COMMON_MIN).map(([w]) => w)),
    ]),
  );
}

/** The words two glosses share (common ones aside), and the first language where they share any. */
function sharedWords(
  a: CheckedMeaning,
  b: CheckedMeaning,
  common: WarningContext['common'],
): { lang: string; words: string[] } | null {
  for (const [lang, text] of Object.entries(a.glosses)) {
    const other = b.glosses[lang];
    if (!other) continue;
    const theirs = [...glossWords(other)];
    const words = [...glossWords(text)].flatMap((w) => {
      const match = theirs.map((x) => sameWord(w, x)).find((x) => x !== null);
      return match && !common?.get(lang)?.has(match) ? [match] : [];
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
  context: WarningContext = {},
): Map<string, FoundWarning[]> {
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

  const out = new Map<string, FoundWarning[]>();
  const add = (m: CheckedMeaning, w: MeaningWarning) => {
    const { key, fingerprint } = markOf(
      m,
      w,
      w.kind === 'similar' || w.kind === 'samePair' ? byId.get(w.other) : undefined,
    );
    const reviewed = context.reviewed?.get(key) === fingerprint;
    out.set(m.id, [...(out.get(m.id) ?? []), { ...w, key, fingerprint, reviewed }]);
  };
  for (const m of live) {
    for (const [otherId, steps] of near(m.id, SIMILAR_MAX_STEPS)) {
      const other = byId.get(otherId)!;
      const shared = sharedWords(m, other, context.common);
      if (shared) add(m, { kind: 'similar', other: otherId, ...shared });
      // Sharing two terms is one step.
      if (steps === 1) {
        const pair = samePair(m, other, langOf);
        if (pair) add(m, { kind: 'samePair', other: otherId, termIds: pair });
      }
    }
    const counts = new Map<string, number>();
    for (const t of m.terms) counts.set(t.lang, (counts.get(t.lang) ?? 0) + 1);
    for (const [lang, count] of counts)
      if (count >= CROWDED_MIN) add(m, { kind: 'crowded', lang, count });
    if (counts.size === 1) add(m, { kind: 'oneLanguage' });
  }
  return out;
}

/**
 * Two terms of different languages on both meanings, where one of the two meanings has no gloss in
 * one of those languages: on that card's back the two would read the same ("mouse", "mouse"), with
 * nothing to tell them apart (D-290). With glosses in both, they are two meanings told apart.
 */
function samePair(
  a: CheckedMeaning,
  b: CheckedMeaning,
  langOf: ReadonlyMap<string, string>,
): [string, string] | null {
  const both = a.terms.map((t) => t.termId).filter((id) => b.terms.some((t) => t.termId === id));
  const told = (lang: string) => !!a.glosses[lang]?.trim() && !!b.glosses[lang]?.trim();
  for (const x of both) {
    const y = both.find(
      (t) => langOf.get(t) !== langOf.get(x) && !(told(langOf.get(t)!) && told(langOf.get(x)!)),
    );
    if (y) return [x, y];
  }
  return null;
}

/**
 * A warning's key and fingerprint (D-290). The key names the warning, the same from either meaning
 * of a pair; the fingerprint is what it was found from: the two meanings' glosses (alike glosses,
 * the same pair: with the pair's terms), the language's terms (crowded), the terms (one language).
 */
function markOf(
  m: CheckedMeaning,
  w: MeaningWarning,
  other: CheckedMeaning | undefined,
): { key: string; fingerprint: string } {
  const glossesOf = (x: CheckedMeaning) =>
    Object.entries(x.glosses)
      .filter(([, t]) => t.trim() !== '')
      .sort(([a], [b]) => (a < b ? -1 : 1));
  const termsOf = (x: CheckedMeaning, lang?: string) =>
    x.terms
      .filter((t) => lang === undefined || t.lang === lang)
      .map((t) => t.termId)
      .sort();
  switch (w.kind) {
    case 'similar':
    case 'samePair': {
      const [a, b] = [m, other!].sort((x, y) => (x.id < y.id ? -1 : 1));
      const parts = [
        glossesOf(a!),
        glossesOf(b!),
        w.kind === 'samePair' ? [...w.termIds].sort() : [],
      ];
      return { key: `${w.kind}:${a!.id}:${b!.id}`, fingerprint: hash(JSON.stringify(parts)) };
    }
    case 'crowded':
      return {
        key: `crowded:${m.id}:${w.lang}`,
        fingerprint: hash(JSON.stringify(termsOf(m, w.lang))),
      };
    case 'oneLanguage':
      return { key: `oneLanguage:${m.id}`, fingerprint: hash(JSON.stringify(termsOf(m))) };
  }
}

/** FNV-1a, 32 bits, as 8 hex digits: enough to tell "changed" from "the same". */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
