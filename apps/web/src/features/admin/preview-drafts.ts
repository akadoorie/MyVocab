import type { AdminTerm } from '@myvocab/contracts';
import type { TermData } from '@myvocab/core';
import { createContext, useContext, useEffect } from 'react';

/**
 * Unsaved edits in the term editor, so the preview shows the card as it will be once saved (D-141).
 * Each field reports its draft under a key while it differs from what is saved, and removes it when
 * it is saved, cancelled or closed:
 * - `literal`: the Literally section's draft (`{ literal, literalSameAsTranslation }`);
 * - `literal:<lang>`: an entry being typed or edited in that language's Literally list;
 * - `explanation:<meaningId>:<lang>`: an explanation being edited (`null` = emptied);
 * - `hints:<meaningId>`, `otherSynonyms:<meaningId>`: this term's lists, with the entry being typed.
 * The term's text comes from the term box directly.
 */
export type PreviewDrafts = Readonly<Record<string, unknown>>;
type SetDraft = (key: string, value: unknown) => void;

const DraftContext = createContext<SetDraft>(() => undefined);
export const PreviewDraftProvider = DraftContext.Provider;

/** Reports `value` under `key` (no key: not in the term editor; `undefined`: nothing unsaved). */
export function useReportDraft(key: string | undefined, value: unknown): void {
  const set = useContext(DraftContext);
  const json = value === undefined ? undefined : JSON.stringify(value);
  useEffect(() => {
    if (key === undefined) return;
    set(key, json === undefined ? undefined : JSON.parse(json));
  }, [key, json, set]);
  useEffect(() => {
    if (key === undefined) return;
    return () => set(key, undefined);
  }, [key, set]);
}

/** The next drafts after one report; the same object when nothing changed (no re-render). */
export function withDraft(drafts: PreviewDrafts, key: string, value: unknown): PreviewDrafts {
  if (value === undefined) {
    if (!(key in drafts)) return drafts;
    const next = { ...drafts };
    delete next[key];
    return next;
  }
  if (JSON.stringify(drafts[key]) === JSON.stringify(value)) return drafts;
  return { ...drafts, [key]: value };
}

type LiteralDraft = { literal: Record<string, string[]>; literalSameAsTranslation: string[] };

/** The term as the card builder sees it, with the unsaved edits applied. */
export function previewTermData(term: AdminTerm, drafts: PreviewDrafts, text: string): TermData {
  const literalDraft = drafts['literal'] as LiteralDraft | undefined;
  const literal = { ...(literalDraft?.literal ?? term.literal) };
  const same = literalDraft?.literalSameAsTranslation ?? term.literalSameAsTranslation;
  for (const [key, value] of Object.entries(drafts)) {
    if (!key.startsWith('literal:')) continue;
    const lang = key.slice('literal:'.length);
    const entries = value as string[];
    if (entries.length > 0) literal[lang] = entries;
    else delete literal[lang];
  }
  return {
    id: term.termId,
    lang: term.lang,
    text,
    literal,
    literalSameAsTranslation: same,
    meanings: term.meanings.map((m) => {
      const explanations: Record<string, string> = { ...m.explanations };
      for (const [key, value] of Object.entries(drafts)) {
        const prefix = `explanation:${m.meaningId}:`;
        if (!key.startsWith(prefix)) continue;
        const lang = key.slice(prefix.length);
        if (typeof value === 'string') explanations[lang] = value;
        else delete explanations[lang];
      }
      return {
        meaningId: m.meaningId,
        explanations,
        terms: m.terms.map((t) => ({ termId: t.termId, lang: t.lang, text: t.text })),
        hints: (drafts[`hints:${m.meaningId}`] as string[] | undefined) ?? m.hints,
        otherSynonyms:
          (drafts[`otherSynonyms:${m.meaningId}`] as string[] | undefined) ?? m.otherSynonyms,
      };
    }),
  };
}
