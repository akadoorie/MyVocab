import type { MeaningGroup } from '@myvocab/contracts';
import { emphasizeHint, hasBoldMarks, meaningWarnings } from '@myvocab/core';
import { live, type ResolveDraft } from './resolve-draft';

/**
 * The Resolve page's notes (D-288): what looks wrong in the meanings around a term, worked out from
 * the draft as it is now, so a note goes away once it is fixed. The checks are the Meanings list's
 * (core's `meaningWarnings`, D-289), each pair said once, with the list's common gloss words and
 * "Reviewed" marks (D-290); a hint without its term is the page's own.
 */
export type ResolveNote =
  /** Two meanings whose glosses in one language share a word: maybe one meaning twice. */
  | { kind: 'similar'; a: string; b: string; lang: string; words: string[] }
  /** Three or more terms in one language: maybe two meanings mixed up. */
  | { kind: 'crowded'; key: string; lang: string; count: number }
  /** A hint where its term isn't found (and no ** marks say which words to bold). */
  | { kind: 'hint'; key: string; termId: string; hint: string }
  /** A meaning with terms in one language only. */
  | { kind: 'oneLanguage'; key: string }
  /** Two terms of different languages together on two meanings. */
  | { kind: 'samePair'; a: string; b: string; termIds: [string, string] };

export function notesOf(d: ResolveDraft, checks?: MeaningGroup['checks']): ResolveNote[] {
  const meanings = live(d).filter((m) => m.links.length > 0);
  const order = new Map(meanings.map((m, i) => [m.key, i]));
  const all = meaningWarnings(
    meanings.map((m) => ({
      id: m.key,
      glosses: m.glosses,
      terms: m.links.map((l) => ({ termId: l.termId, lang: d.terms[l.termId]?.lang ?? '' })),
    })),
    checks && {
      common: new Map(Object.entries(checks.common).map(([lang, w]) => [lang, new Set(w)])),
      reviewed: new Map(checks.reviewed.map((r) => [r.key, r.fingerprint])),
    },
  );
  const warnings = new Map([...all].map(([id, list]) => [id, list.filter((w) => !w.reviewed)]));
  const pairs: ResolveNote[] = [];
  const own: ResolveNote[] = [];
  for (const m of meanings) {
    for (const w of warnings.get(m.key) ?? []) {
      // A pair is said once, from the first of the two.
      if (w.kind === 'similar' && order.get(m.key)! < order.get(w.other)!)
        pairs.push({ kind: 'similar', a: m.key, b: w.other, lang: w.lang, words: w.words });
      if (w.kind === 'samePair' && order.get(m.key)! < order.get(w.other)!)
        pairs.push({ kind: 'samePair', a: m.key, b: w.other, termIds: w.termIds });
      if (w.kind === 'crowded')
        own.push({ kind: 'crowded', key: m.key, lang: w.lang, count: w.count });
      if (w.kind === 'oneLanguage') own.push({ kind: 'oneLanguage', key: m.key });
    }
    for (const l of m.links) {
      const text = d.terms[l.termId]?.text ?? '';
      for (const hint of l.hints) {
        if (hasBoldMarks(hint) || emphasizeHint(hint, text).some((p) => p.bold)) continue;
        own.push({ kind: 'hint', key: m.key, termId: l.termId, hint });
      }
    }
  }
  return [...pairs, ...own];
}
