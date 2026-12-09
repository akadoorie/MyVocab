import {
  DEFAULT_CARD_LABELS,
  resolveCardLabels,
  type CardLabels,
  type CardLabelsDraft,
} from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { homeQuery } from '../../lib/session';

/** A language's card labels (D-229). */
type LabelsOf = (lang: string) => CardLabels;

const englishOnly: LabelsOf = () => DEFAULT_CARD_LABELS;
const CardLabelsContext = createContext<LabelsOf>(englishOnly);

/** The card labels of a language: its own, else English. */
export const useCardLabels = (): LabelsOf => useContext(CardLabelsContext);

/**
 * Gives the cards below it each language's labels from a list of languages: the home data's
 * (complete already) or the admin's (each language's own, completed here from the English row).
 * Until the list is there, and for a language not in it, the English labels.
 */
export function CardLabelsProvider({
  languages,
  children,
}: {
  languages: readonly { code: string; labels: Partial<CardLabelsDraft> }[] | undefined;
  children: ReactNode;
}) {
  const value = useMemo<LabelsOf>(() => {
    if (!languages) return englishOnly;
    const english = languages.find((l) => l.code === 'en')?.labels;
    const byCode = new Map(languages.map((l) => [l.code, resolveCardLabels(l.labels, english)]));
    const fallback = resolveCardLabels(undefined, english);
    return (lang) => byCode.get(lang) ?? fallback;
  }, [languages]);
  return <CardLabelsContext.Provider value={value}>{children}</CardLabelsContext.Provider>;
}

/**
 * The app-wide labels, from the home data. It only reads what the pages have already loaded
 * (`enabled: false`), so a page that doesn't need the home data doesn't load it for this.
 */
export function HomeCardLabels({ children }: { children: ReactNode }) {
  const languages = useQuery({ ...homeQuery, select: (h) => h.languages, enabled: false }).data;
  return <CardLabelsProvider languages={languages}>{children}</CardLabelsProvider>;
}
