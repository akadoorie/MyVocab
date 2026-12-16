import type { MeaningGroup, MeaningGroupSave } from '@myvocab/contracts';
import {
  buildCard,
  finalMeaningOrder,
  isPlayable,
  type ReadyCard,
  type TermData,
  type TermMeaning,
} from '@myvocab/core';

/**
 * The Resolve page's draft (D-288): the meanings around a term, as they will be saved. Pure
 * functions, no React: each operation returns a new draft; `changesOf` compares it with the group as
 * loaded and gives the save's body and the change list.
 */

/** A term the page knows: from the group, or added on the page (found by the term picker). */
export type ResolveTerm = {
  termId: string;
  lang: string;
  text: string;
  isCard: boolean;
  /** Its whole data, for the cards before and after; null for a term added on the page. */
  data: TermData | null;
};

export type Lists = { hints: string[]; otherSynonyms: string[] };
export type ListName = keyof Lists;
export type DraftLink = Lists & { termId: string };

export type DraftMeaning = {
  /** The meaning's id, or `new:N` for one made on the page. */
  key: string;
  meaningId: string | null;
  version: number | null;
  /** A, B, C… in the order shown; it stays while the page is open. */
  letter: string;
  glosses: Record<string, string>;
  /** Its terms: in each language, in the order listed. */
  links: DraftLink[];
  /** Merged into another meaning: shown faded, with the way back while that one is as it was. */
  merged: {
    into: string;
    before: { from: DraftMeaning; into: DraftMeaning };
    after: string;
  } | null;
};

export type ResolveDraft = {
  meanings: DraftMeaning[];
  terms: Record<string, ResolveTerm>;
  /** Next number for a new meaning's key. */
  next: number;
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letterAt = (i: number) =>
  i < LETTERS.length ? LETTERS[i]! : `${LETTERS[Math.floor(i / 26) - 1]}${LETTERS[i % 26]}`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Each list without repeats, in order (a merge joins two). */
const joinLists = (a: readonly string[], b: readonly string[]) => [
  ...a,
  ...b.filter((x) => !a.includes(x)),
];
/** A text that keeps its own direction inside an English sentence. */
export const q = (text: string) => `“⁨${text}⁩”`;

export function draftOf(group: MeaningGroup): ResolveDraft {
  return {
    meanings: group.meanings.map((m, i) => ({
      key: m.meaningId,
      meaningId: m.meaningId,
      version: m.version,
      letter: letterAt(i),
      glosses: { ...m.glosses },
      links: m.terms.map((t) => ({
        termId: t.termId,
        hints: [...t.hints],
        otherSynonyms: [...t.otherSynonyms],
      })),
      merged: null,
    })),
    terms: Object.fromEntries(
      group.terms.map((t) => [
        t.termId,
        { termId: t.termId, lang: t.lang, text: t.text, isCard: t.isCard, data: t.data },
      ]),
    ),
    next: 1,
  };
}

export const live = (d: ResolveDraft) => d.meanings.filter((m) => m.merged === null);
export const meaningOf = (d: ResolveDraft, key: string) => d.meanings.find((m) => m.key === key)!;
const update = (d: ResolveDraft, key: string, change: (m: DraftMeaning) => DraftMeaning) => ({
  ...d,
  meanings: d.meanings.map((m) => (m.key === key ? change(m) : m)),
});
export const linkOf = (m: DraftMeaning, termId: string) =>
  m.links.find((l) => l.termId === termId) ?? null;

/** The meanings a term can move or be added to: the others, without it. */
export const targetsFor = (d: ResolveDraft, termId: string, from: string) =>
  live(d).filter((m) => m.key !== from && !linkOf(m, termId));

/** The term's terms of one language on a meaning, in order. */
export const linksIn = (d: ResolveDraft, m: DraftMeaning, lang: string) =>
  m.links.filter((l) => d.terms[l.termId]?.lang === lang);

/** A meaning made on the page, empty. */
export function addMeaning(d: ResolveDraft): { draft: ResolveDraft; key: string } {
  const key = `new:${d.next}`;
  const meaning: DraftMeaning = {
    key,
    meaningId: null,
    version: null,
    letter: letterAt(d.meanings.length),
    glosses: {},
    links: [],
    merged: null,
  };
  return { draft: { ...d, meanings: [...d.meanings, meaning], next: d.next + 1 }, key };
}

/** Moves a term to another meaning (`to: null`: a new one), with its lists. */
export function moveTerm(d: ResolveDraft, termId: string, from: string, to: string | null) {
  let draft = d;
  let target = to;
  if (target === null) ({ draft, key: target } = addMeaning(d));
  const link = linkOf(meaningOf(draft, from), termId);
  if (!link) return d;
  draft = update(draft, from, (m) => ({ ...m, links: m.links.filter((l) => l !== link) }));
  return update(draft, target, (m) => ({ ...m, links: [...m.links, link] }));
}

/** Adds a term to another meaning too (`to: null`: a new one), with empty lists there. */
export function alsoAdd(d: ResolveDraft, termId: string, to: string | null) {
  let draft = d;
  let target = to;
  if (target === null) ({ draft, key: target } = addMeaning(d));
  if (linkOf(meaningOf(draft, target), termId)) return d;
  return update(draft, target, (m) => ({
    ...m,
    links: [...m.links, { termId, hints: [], otherSynonyms: [] }],
  }));
}

/** Adds a term the page didn't have (found by the picker). */
export function addTerm(d: ResolveDraft, key: string, term: ResolveTerm) {
  const terms = d.terms[term.termId] ? d.terms : { ...d.terms, [term.termId]: term };
  return alsoAdd({ ...d, terms }, term.termId, key);
}

export function takeOff(d: ResolveDraft, termId: string, key: string) {
  return update(d, key, (m) => ({ ...m, links: m.links.filter((l) => l.termId !== termId) }));
}

/** Moves a hint (or another synonym) to the same term on another meaning. */
export function moveEntry(
  d: ResolveDraft,
  termId: string,
  list: ListName,
  index: number,
  from: string,
  to: string,
) {
  const entry = linkOf(meaningOf(d, from), termId)?.[list][index];
  if (entry === undefined || !linkOf(meaningOf(d, to), termId)) return d;
  const draft = deleteEntry(d, termId, list, index, from);
  return update(draft, to, (m) => ({
    ...m,
    links: m.links.map((l) =>
      l.termId === termId ? { ...l, [list]: joinLists(l[list], [entry]) } : l,
    ),
  }));
}

export function deleteEntry(
  d: ResolveDraft,
  termId: string,
  list: ListName,
  index: number,
  key: string,
) {
  return update(d, key, (m) => ({
    ...m,
    links: m.links.map((l) =>
      l.termId === termId ? { ...l, [list]: l[list].filter((_, i) => i !== index) } : l,
    ),
  }));
}

export function setGloss(d: ResolveDraft, key: string, lang: string, text: string) {
  return update(d, key, (m) => {
    const glosses = { ...m.glosses };
    if (text === '') delete glosses[lang];
    else glosses[lang] = text;
    return { ...m, glosses };
  });
}

/** Languages where both meanings have a gloss, and they differ: a merge asks which to keep. */
export function glossConflicts(d: ResolveDraft, from: string, into: string): string[] {
  const a = meaningOf(d, from).glosses;
  const b = meaningOf(d, into).glosses;
  return Object.keys(a).filter(
    (code) => b[code] !== undefined && b[code].trim() !== a[code]!.trim(),
  );
}

/**
 * Merges `from` into `into`: its terms join `into` (a term on both keeps both lists, joined), a
 * gloss only `from` has is kept, and `takeFrom` names the languages where its gloss replaces
 * `into`'s. `from` stays on the page, faded, with the way back.
 */
export function merge(d: ResolveDraft, from: string, into: string, takeFrom: readonly string[]) {
  const a = meaningOf(d, from);
  const b = meaningOf(d, into);
  const links = [...b.links];
  for (const l of a.links) {
    const i = links.findIndex((x) => x.termId === l.termId);
    if (i < 0) links.push(l);
    else
      links[i] = {
        ...links[i]!,
        hints: joinLists(links[i]!.hints, l.hints),
        otherSynonyms: joinLists(links[i]!.otherSynonyms, l.otherSynonyms),
      };
  }
  const glosses = { ...b.glosses };
  for (const [code, text] of Object.entries(a.glosses)) {
    if (glosses[code] === undefined || takeFrom.includes(code)) glosses[code] = text;
  }
  const merged: DraftMeaning = { ...b, links, glosses };
  return {
    ...d,
    meanings: d.meanings.map((m) => {
      if (m.key === into) return merged;
      if (m.key === from)
        return {
          ...m,
          links: [],
          glosses: {},
          merged: { into, before: { from: a, into: b }, after: JSON.stringify(merged) },
        };
      return m;
    }),
  };
}

/** A merge can be taken back while the meaning it went into is as the merge left it. */
export const canUnmerge = (d: ResolveDraft, key: string) => {
  const m = meaningOf(d, key);
  return m.merged !== null && JSON.stringify(meaningOf(d, m.merged.into)) === m.merged.after;
};

export function unmerge(d: ResolveDraft, key: string) {
  const m = meaningOf(d, key);
  if (!m.merged || !canUnmerge(d, key)) return d;
  const { from, into } = m.merged.before;
  return {
    ...d,
    meanings: d.meanings.map((x) => (x.key === key ? from : x.key === into.key ? into : x)),
  };
}

/** A gloss or list as saved: trimmed, empty ones left out. */
const cleanGlosses = (g: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(g)
      .map(([c, t]) => [c, t.trim()] as const)
      .filter(([, t]) => t.length > 0),
  );

/** One line of "What Save does". `danger`: something is deleted. */
export type ChangeLine = { text: string; danger?: boolean };

export type Changes = { body: MeaningGroupSave; lines: ChangeLine[]; count: number };

export function changesOf(d: ResolveDraft, group: MeaningGroup): Changes {
  const loaded = draftOf(group);
  const before = new Map(loaded.meanings.map((m) => [m.key, m]));
  const name = (key: string) => `${meaningOf(d, key).letter}`;
  const text = (termId: string) => q(d.terms[termId]?.text ?? '');
  const lines: ChangeLine[] = [];

  // Merges first: they explain the terms that move with them.
  const mergedFrom = new Map<string, string>();
  for (const m of d.meanings) {
    if (!m.merged) continue;
    mergedFrom.set(m.key, m.merged.into);
    lines.push({
      text: `${m.letter} merged into ${name(m.merged.into)}; ${m.letter} is deleted.`,
    });
  }
  // Each term: the meanings it left and joined.
  for (const termId of Object.keys(d.terms)) {
    const was = loaded.meanings.filter((m) => linkOf(m, termId)).map((m) => m.key);
    const now = live(d)
      .filter((m) => linkOf(m, termId))
      .map((m) => m.key);
    // Left with a merge: only when it isn't on the meaning merged into.
    const left = was.filter(
      (k) => !now.includes(k) && !(mergedFrom.has(k) && now.includes(mergedFrom.get(k)!)),
    );
    const joined = now.filter(
      (k) =>
        !was.includes(k) && ![...mergedFrom].some(([f, into]) => into === k && was.includes(f)),
    );
    const lost = (k: string) => {
      const l = linkOf(before.get(k)!, termId)!;
      return l.hints.length + l.otherSynonyms.length;
    };
    left.forEach((k, i) => {
      const to = joined[i];
      if (to) lines.push({ text: `${text(termId)} moved from ${name(k)} to ${name(to)}.` });
      else {
        const n = lost(k);
        lines.push({
          text: `${text(termId)} taken off ${name(k)}${n > 0 ? `: ${n === 1 ? 'its hint' : `its ${n} hints and other synonyms`} there ${n === 1 ? 'is' : 'are'} deleted` : ''}.`,
          danger: n > 0,
        });
      }
    });
    joined.slice(left.length).forEach((k) => {
      lines.push({ text: `${text(termId)} added to ${name(k)}.` });
    });
    // Its hints and other synonyms: moved between its meanings, or deleted.
    for (const list of ['hints', 'otherSynonyms'] as const) {
      const label = list === 'hints' ? 'Hint' : 'Other synonym';
      for (const m of loaded.meanings) {
        const l = linkOf(m, termId);
        if (!l || !now.includes(m.key)) continue;
        for (const entry of l[list]) {
          if (linkOf(meaningOf(d, m.key), termId)![list].includes(entry)) continue;
          const there = live(d).find(
            (x) => x.key !== m.key && linkOf(x, termId)?.[list].includes(entry),
          );
          lines.push(
            there
              ? { text: `${label} ${q(entry)} moved from ${name(m.key)} to ${name(there.key)}.` }
              : { text: `${label} ${q(entry)} of ${text(termId)} deleted.`, danger: true },
          );
        }
      }
    }
  }
  // Glosses, on meanings that stay.
  for (const m of live(d)) {
    const was = cleanGlosses(before.get(m.key)?.glosses ?? {});
    const now = cleanGlosses(m.glosses);
    for (const code of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (was[code] === now[code]) continue;
      const what =
        was[code] === undefined ? 'added' : now[code] === undefined ? 'removed' : 'changed';
      lines.push({ text: `${m.letter}: the ${code} gloss ${what}.`, danger: what === 'removed' });
    }
    if (m.meaningId && m.links.length === 0 && (before.get(m.key)?.links.length ?? 0) > 0) {
      lines.push({ text: `${m.letter} has no terms left: it is deleted.`, danger: true });
    }
    if (!m.meaningId && m.links.length > 0) lines.push({ text: `${m.letter} is a new meaning.` });
  }

  const body: MeaningGroupSave = {
    meanings: d.meanings.flatMap((m): MeaningGroupSave['meanings'] => {
      const terms = m.links.map((l) => ({
        termId: l.termId,
        hints: l.hints,
        otherSynonyms: l.otherSynonyms,
      }));
      const glosses = cleanGlosses(m.glosses);
      if (m.meaningId) return [{ meaningId: m.meaningId, version: m.version!, glosses, terms }];
      return m.links.length > 0 ? [{ new: m.key, glosses, terms }] : [];
    }),
    termVersions: Object.fromEntries(group.terms.map((t) => [t.termId, t.version])),
  };
  // Lines can miss a change only in order within a language: count it so Save stays on.
  const changed = !same(
    body.meanings.filter((m) => m.meaningId),
    changesBase(group),
  );
  const count = lines.length > 0 ? lines.length : changed ? 1 : 0;
  if (count > 0 && lines.length === 0) lines.push({ text: 'The order of terms changes.' });
  return { body, lines, count };
}

/** The group as loaded, in the save's form, to see whether anything differs. */
function changesBase(group: MeaningGroup) {
  return group.meanings.map((m) => ({
    meaningId: m.meaningId,
    version: m.version,
    glosses: cleanGlosses(m.glosses),
    terms: m.terms.map((t) => ({
      termId: t.termId,
      hints: t.hints,
      otherSynonyms: t.otherSynonyms,
    })),
  }));
}

/** Each term's data after the save (null for one the page has no data for). */
export function termDataAfter(d: ResolveDraft, group: MeaningGroup): Map<string, TermData> {
  const groupKeys = new Set(group.meanings.map((m) => m.meaningId));
  const byKey = new Map(live(d).map((m) => [m.key, m]));
  const out = new Map<string, TermData>();
  for (const t of Object.values(d.terms)) {
    if (!t.data) continue;
    const stored = t.data.meanings.map((m) => m.meaningId);
    const joined = live(d)
      .filter((m) => linkOf(m, t.termId))
      .map((m) => m.key);
    const order = finalMeaningOrder(stored, groupKeys, joined, (k) => joined.includes(k));
    const kept = new Map(t.data.meanings.map((m) => [m.meaningId, m]));
    const meanings = order.flatMap((key): TermMeaning[] => {
      const m = byKey.get(key);
      if (!m) {
        const k = kept.get(key);
        return k && !groupKeys.has(key) ? [k] : [];
      }
      const own = linkOf(m, t.termId)!;
      return [
        {
          meaningId: key,
          glosses: cleanGlosses(m.glosses),
          terms: m.links
            .filter((l) => l.termId !== t.termId)
            .map((l) => ({
              termId: l.termId,
              lang: d.terms[l.termId]?.lang ?? '',
              text: d.terms[l.termId]?.text ?? '',
            }))
            .sort((a, b) => (a.lang < b.lang ? -1 : a.lang > b.lang ? 1 : 0)),
          hints: own.hints,
          otherSynonyms: own.otherSynonyms,
        },
      ];
    });
    out.set(t.termId, { ...t.data, meanings });
  }
  return out;
}

/** A card that changes: its term, direction, and the card before and after (null: not playable). */
export type CardChange = {
  termId: string;
  text: string;
  lang: string;
  target: string;
  before: ReadyCard | null;
  after: ReadyCard | null;
};

const cardOf = (data: TermData, target: string) =>
  isPlayable(data, target) ? buildCard(data, target) : null;

/** The cards learners see that the save changes, in the directions that are on. */
export function cardChanges(
  d: ResolveDraft,
  group: MeaningGroup,
  directions: (from: string) => string[],
): CardChange[] {
  const after = termDataAfter(d, group);
  const out: CardChange[] = [];
  for (const t of Object.values(d.terms)) {
    if (!t.isCard || !t.data) continue;
    const next = after.get(t.termId)!;
    for (const target of directions(t.lang)) {
      const before = cardOf(t.data, target);
      const now = cardOf(next, target);
      if (same(before, now) || (before === null && now === null)) continue;
      out.push({ termId: t.termId, text: t.text, lang: t.lang, target, before, after: now });
    }
  }
  return out;
}

/** A card's back, one entry per meaning: its translations, or its gloss where it has none. */
export function backParts(card: ReadyCard): string[] {
  return card.back.meanings.map((m) =>
    m.translations.length > 0 ? m.translations.join(', ') : (m.gloss ?? ''),
  );
}

/** A card's back in one line: "1. a, b  2. c" (for comparing; the page shows `backParts`). */
export function backLine(card: ReadyCard | null): string {
  if (!card) return 'not playable';
  const parts = backParts(card);
  return parts.length === 1 ? parts[0]! : parts.map((p, i) => `${i + 1}. ${p}`).join('  ');
}
