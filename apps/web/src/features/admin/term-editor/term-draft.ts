import type {
  AdminTerm,
  AdminTermSave,
  TermMeaningsBrief,
  TermMeaningSave,
} from '@myvocab/contracts';
import { strategyFor, type TermData } from '@myvocab/core';

/**
 * The term editor's draft (D-242): everything on the page, saved or not, in one object. Nothing is
 * sent until Save; `changesOf` compares it with the term as loaded. Pure functions, no React.
 */

/** A term on a meaning. `termId` is null until the server has found or created it. */
export type DraftTerm = {
  termId: string | null;
  lang: string;
  text: string;
  isCard: boolean;
  awaitingApproval: boolean;
  /**
   * What the term has in this meaning, as saved (terms that were on it when the page loaded):
   * taking it off the meaning deletes them, so the editor asks first (D-287).
   */
  hints?: readonly string[];
  otherSynonyms?: readonly string[];
};

/** Something saved that a removal deletes with it (D-287). */
export const losesLists = (x: { hints?: readonly string[]; otherSynonyms?: readonly string[] }) =>
  (x.hints?.length ?? 0) + (x.otherSynonyms?.length ?? 0) > 0;

export type DraftMeaning = {
  /** Stays the same while the page is open, also once a new meaning is saved and gets its id. */
  key: string;
  /**
   * - `kept`: the term has it; `version` is the one its edits are based on;
   * - `joined`: another term's meaning, joined on Save (its glosses and terms aren't edited here);
   * - `new`: created on Save.
   */
  source:
    | { kind: 'kept'; meaningId: string; version: number }
    | { kind: 'joined'; meaningId: string }
    | { kind: 'new' };
  glosses: Record<string, string>;
  terms: DraftTerm[];
  hints: string[];
  otherSynonyms: string[];
  /** Typed in an "Add…" box but not added yet: it shows on the card and is saved too. */
  typedTerms: Record<string, string>;
  typedHint: string;
  typedOtherSynonym: string;
};

export type TermDraft = {
  text: string;
  isCard: boolean;
  inSampleSet: boolean;
  topicIds: number[];
  literal: Record<string, string[]>;
  typedLiteral: Record<string, string>;
  /** Languages marked "Same as the translation"; their entries stay here, but aren't saved. */
  sameAsTranslation: string[];
  meanings: DraftMeaning[];
};

export const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The term as loaded, as a draft. `keys`: the keys its meanings had on the page before a save, in
 * order, so the page keeps its fields (and the focus) when the saved term comes back.
 */
export function draftOf(term: AdminTerm, keys: readonly string[] = []): TermDraft {
  return {
    text: term.text,
    isCard: term.isCard,
    inSampleSet: term.inSampleSet,
    topicIds: [...term.topicIds].sort((a, b) => a - b),
    literal: structuredClone(term.literal),
    typedLiteral: {},
    sameAsTranslation: [...term.literalSameAsTranslation].sort(),
    meanings: term.meanings.map((m, i) => ({
      key: keys[i] ?? m.meaningId,
      source: { kind: 'kept', meaningId: m.meaningId, version: m.version },
      glosses: { ...m.glosses },
      terms: m.terms.map((t) => ({ ...t })),
      hints: [...m.hints],
      otherSynonyms: [...m.otherSynonyms],
      typedTerms: {},
      typedHint: '',
      typedOtherSynonym: '',
    })),
  };
}

export const newMeaning = (key: string): DraftMeaning => ({
  key,
  source: { kind: 'new' },
  glosses: {},
  terms: [],
  hints: [],
  otherSynonyms: [],
  typedTerms: {},
  typedHint: '',
  typedOtherSynonym: '',
});

/** "Is it one of these?" → this one: the meaning as another term has it, with that term on it. */
export function joinedMeaning(
  draft: DraftMeaning,
  found: TermMeaningsBrief,
  meaningId: string,
): DraftMeaning {
  const meaning = found.meanings.find((m) => m.meaningId === meaningId);
  const { meanings: _, ...term } = found;
  return {
    ...draft,
    source: { kind: 'joined', meaningId },
    glosses: { ...meaning?.glosses },
    terms: [term, ...(meaning?.terms ?? [])],
    typedTerms: {},
  };
}

/** A list as it will be saved: trimmed, emptied entries gone, the text typed in its box last. */
function settledList(entries: readonly string[], typed = ''): string[] {
  const list = entries.map((e) => e.trim()).filter((e) => e.length > 0);
  const last = typed.trim();
  return last && !list.some((e) => sameText(e, last)) ? [...list, last] : list;
}

/** The draft as Save sends it and the card shows it: typed text counts, empty fields don't. */
export function settled(draft: TermDraft, lang: string): TermDraft {
  const text = draft.text.trim();
  const literalCodes = new Set([...Object.keys(draft.literal), ...Object.keys(draft.typedLiteral)]);
  return {
    ...draft,
    text,
    literal: Object.fromEntries(
      [...literalCodes]
        .sort()
        .filter((code) => !draft.sameAsTranslation.includes(code))
        .map((code) => [code, settledList(draft.literal[code] ?? [], draft.typedLiteral[code])])
        .filter(([, list]) => list!.length > 0),
    ) as Record<string, string[]>,
    typedLiteral: {},
    meanings: draft.meanings.map((m) => {
      const terms = [...m.terms];
      for (const [code, typed] of Object.entries(m.typedTerms)) {
        const word = typed.trim();
        // Nothing typed, already there, or the term itself.
        if (!word || terms.some((t) => t.lang === code && sameText(t.text, word))) continue;
        if (code === lang && sameText(word, text)) continue;
        terms.push({
          termId: null,
          lang: code,
          text: word,
          isCard: false,
          awaitingApproval: false,
        });
      }
      return {
        ...m,
        glosses: Object.fromEntries(
          Object.entries(m.glosses)
            .map(([code, gloss]) => [code, gloss.trim()] as const)
            .filter(([, gloss]) => gloss.length > 0),
        ),
        terms,
        hints: settledList(m.hints, m.typedHint),
        otherSynonyms: settledList(m.otherSynonyms, m.typedOtherSynonym),
        typedTerms: {},
        typedHint: '',
        typedOtherSynonym: '',
      };
    }),
  };
}

/** Nothing in it at all (settled): a new meaning like this is simply not saved. */
const isEmpty = (m: DraftMeaning) =>
  Object.keys(m.glosses).length === 0 &&
  m.terms.length === 0 &&
  m.hints.length === 0 &&
  m.otherSynonyms.length === 0;

/** A new meaning with nothing typed in it: it can go without asking. */
export const isBlank = (m: DraftMeaning, lang: string) =>
  m.source.kind === 'new' && isEmpty(settled({ ...emptyDraft, meanings: [m] }, lang).meanings[0]!);
const emptyDraft: TermDraft = {
  text: '',
  isCard: true,
  inSampleSet: false,
  topicIds: [],
  literal: {},
  typedLiteral: {},
  sameAsTranslation: [],
  meanings: [],
};

/** A term on a meaning, for comparing: by id, or by text until it has one. */
const termKey = (t: DraftTerm) => t.termId ?? `${t.lang}:${t.text.toLowerCase()}`;

export type Changes = {
  /** What "N unsaved changes" counts: one per field changed, meaning added, removed or moved. */
  count: number;
  /** The save's body (PUT /api/admin/terms/:id). */
  body: AdminTermSave;
  /** The keys of the meanings sent, in order: an error's `meanings[i]` is `keys[i]` on the page. */
  keys: string[];
};

/** What differs between the draft and the term as loaded. */
export function changesOf(draft: TermDraft, term: AdminTerm): Changes {
  const now = settled(draft, term.lang);
  const was = settled(draftOf(term), term.lang);
  let count = 0;
  const body: AdminTermSave = { version: term.version, meanings: [], removeMeanings: [] };

  if (now.text !== was.text) {
    body.text = now.text;
    count += 1;
  }
  if (now.isCard !== was.isCard) {
    body.isCard = now.isCard;
    count += 1;
  }
  if (now.inSampleSet !== was.inSampleSet) {
    body.inSampleSet = now.inSampleSet;
    count += 1;
  }
  if (!equal(now.topicIds, was.topicIds)) {
    body.topicIds = now.topicIds;
    count += 1;
  }
  // One change per language: its entries, or "Same as the translation".
  const literalOf = (d: TermDraft, code: string) =>
    d.sameAsTranslation.includes(code) ? 'same' : (d.literal[code] ?? []);
  const literalCodes = new Set(
    [now, was].flatMap((d) => [...Object.keys(d.literal), ...d.sameAsTranslation]),
  );
  const literalChanges = [...literalCodes].filter(
    (code) => !equal(literalOf(now, code), literalOf(was, code)),
  ).length;
  if (literalChanges > 0) {
    body.literal = now.literal;
    body.literalSameAsTranslation = now.sameAsTranslation;
    count += literalChanges;
  }

  const sent = now.meanings.filter((m) => m.source.kind !== 'new' || !isEmpty(m));
  const meaningIdOf = (m: DraftMeaning) => (m.source.kind === 'kept' ? m.source.meaningId : null);
  const keptIds = sent.map(meaningIdOf).filter((id) => id !== null);
  const wasIds = term.meanings.map((m) => m.meaningId);
  body.removeMeanings = wasIds.filter((id) => !keptIds.includes(id));
  count += body.removeMeanings.length;
  if (
    !equal(
      keptIds,
      wasIds.filter((id) => keptIds.includes(id)),
    )
  ) {
    count += 1;
  }

  for (const m of sent) {
    if (m.source.kind === 'new') {
      const translations: Record<string, string[]> = {};
      for (const t of m.terms) (translations[t.lang] ??= []).push(t.text);
      body.meanings.push({
        new: {
          glosses: m.glosses,
          translations,
          hints: m.hints,
          otherSynonyms: m.otherSynonyms,
        },
      });
      count += 1;
      continue;
    }
    if (m.source.kind === 'joined') {
      body.meanings.push({
        join: m.source.meaningId,
        ...(m.hints.length > 0 ? { hints: m.hints } : {}),
        ...(m.otherSynonyms.length > 0 ? { otherSynonyms: m.otherSynonyms } : {}),
      });
      count += 1;
      continue;
    }
    const { meaningId, version } = m.source;
    const before = was.meanings.find((x) => meaningIdOf(x) === meaningId)!;
    const change: TermMeaningSave & { meaningId: string } = { meaningId, version };
    const glosses: Record<string, string | null> = {};
    for (const code of new Set([...Object.keys(m.glosses), ...Object.keys(before.glosses)])) {
      if (m.glosses[code] !== before.glosses[code]) glosses[code] = m.glosses[code] ?? null;
    }
    if (Object.keys(glosses).length > 0) {
      change.glosses = glosses;
      count += Object.keys(glosses).length;
    }
    const had = new Set(before.terms.map(termKey));
    const has = new Set(m.terms.map(termKey));
    const added = m.terms.filter((t) => !had.has(termKey(t)));
    const removed = before.terms.filter((t) => !has.has(termKey(t)));
    if (added.length > 0) change.addTerms = added.map((t) => ({ lang: t.lang, text: t.text }));
    if (removed.length > 0) change.removeTerms = removed.map((t) => t.termId!);
    count += new Set([...added, ...removed].map((t) => t.lang)).size;
    if (!equal(m.hints, before.hints)) {
      change.hints = m.hints;
      count += 1;
    }
    if (!equal(m.otherSynonyms, before.otherSynonyms)) {
      change.otherSynonyms = m.otherSynonyms;
      count += 1;
    }
    body.meanings.push(change);
  }
  return { count, body, keys: sent.map((m) => m.key) };
}

/** The draft as the card builder sees it; a meaning's id here is its key on the page. */
export function termDataOf(draft: TermDraft, term: AdminTerm): TermData {
  const now = settled(draft, term.lang);
  return {
    id: term.termId,
    lang: term.lang,
    text: now.text,
    literal: now.literal,
    literalSameAsTranslation: now.sameAsTranslation,
    meanings: now.meanings.map((m) => ({
      meaningId: m.key,
      glosses: m.glosses,
      terms: m.terms.map((t) => ({
        termId: t.termId ?? `new:${t.lang}:${t.text}`,
        lang: t.lang,
        text: t.text,
      })),
      hints: m.hints,
      otherSynonyms: m.otherSynonyms,
    })),
  };
}

/** The keys of the meanings on the card into `target`, in the card's order. */
export function keysOnCard(data: TermData, target: string): string[] {
  const strategy = strategyFor(data.lang, target);
  return data.meanings
    .filter((m) => strategy.meaning(data, m, target) !== null)
    .map((m) => m.meaningId);
}

/** The list with one entry moved from one place to another. */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
