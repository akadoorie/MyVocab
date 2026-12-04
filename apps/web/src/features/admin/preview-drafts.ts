import type { AdminTerm, NewMeaning } from '@myvocab/contracts';
import type { TermData } from '@myvocab/core';
import { createContext, useContext, useEffect } from 'react';

/**
 * Unsaved edits in the term editor, so the preview shows the card as it will be once saved (D-141).
 * Each field reports its draft under a key while it differs from what is saved, and removes it when
 * it is saved, cancelled or closed:
 * - `literal`: the Literally section's draft (`{ literal, literalSameAsTranslation }`);
 * - `literal:<lang>`: an entry being typed or edited in that language's Literally list;
 * - `gloss:<meaningId>:<lang>`: a gloss being edited (`null` = emptied);
 * - `hints:<meaningId>`, `otherSynonyms:<meaningId>`: this term's lists, with the entry being typed;
 * - `terms:<meaningId>:<lang>`: a translation or synonym being typed, not yet added (D-152); shown
 *   last in that language, where it goes once added;
 * - `newMeaning`: the New meaning box (D-148), as Save meaning would send it; shown as the last
 *   meaning, where it goes once saved.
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
  const draft = drafts['newMeaning'] as Required<NewMeaning> | undefined;
  const newMeaning: TermData['meanings'] = draft
    ? [
        {
          meaningId: 'new-meaning',
          glosses: draft.glosses,
          terms: Object.entries(draft.translations).flatMap(([lang, texts]) =>
            texts.map((t) => ({ termId: `new:${lang}:${t}`, lang, text: t })),
          ),
          hints: draft.hints,
          otherSynonyms: draft.otherSynonyms,
        },
      ]
    : [];
  return {
    id: term.termId,
    lang: term.lang,
    text,
    literal,
    literalSameAsTranslation: same,
    meanings: [
      ...term.meanings.map((m) => {
        const glosses: Record<string, string> = { ...m.glosses };
        for (const [key, value] of Object.entries(drafts)) {
          const prefix = `gloss:${m.meaningId}:`;
          if (!key.startsWith(prefix)) continue;
          const lang = key.slice(prefix.length);
          if (typeof value === 'string') glosses[lang] = value;
          else delete glosses[lang];
        }
        const terms = m.terms.map((t) => ({ termId: t.termId, lang: t.lang, text: t.text }));
        for (const [key, value] of Object.entries(drafts)) {
          const prefix = `terms:${m.meaningId}:`;
          if (!key.startsWith(prefix) || typeof value !== 'string') continue;
          const lang = key.slice(prefix.length);
          terms.push({ termId: `new:${lang}:${value}`, lang, text: value });
        }
        return {
          meaningId: m.meaningId,
          glosses,
          terms,
          hints: (drafts[`hints:${m.meaningId}`] as string[] | undefined) ?? m.hints,
          otherSynonyms:
            (drafts[`otherSynonyms:${m.meaningId}`] as string[] | undefined) ?? m.otherSynonyms,
        };
      }),
      ...newMeaning,
    ],
  };
}
