/**
 * The card's labels, per language (D-229): the card back's labels are in the target language, the
 * hints area's in the source language, whatever the app's language. A language keeps its own in
 * the `languages` table; a missing one falls back to English.
 */
export const CARD_LABEL_KEYS = [
  'translation',
  'translationAlsoLiteral',
  'gloss',
  'literal',
  'synonyms',
  'noSynonyms',
  'noHints',
] as const;
export type CardLabelKey = (typeof CARD_LABEL_KEYS)[number];

/** Every label, ready to show. */
export type CardLabels = Record<CardLabelKey, string>;
/** A language's own labels, as stored: null = not written (the English one is shown). */
export type CardLabelsDraft = Record<CardLabelKey, string | null>;

/** The built-in English labels: the last fallback, and the placeholders in the admin form. */
export const DEFAULT_CARD_LABELS: CardLabels = {
  /** Short, so the label column stays narrow and the back text gets the width (D-230). */
  translation: 'Trans.',
  /** "+ literal" goes on its own line, for the same reason. */
  translationAlsoLiteral: 'Trans.\n+ literal',
  /** One short word, for the same reason (D-159). */
  gloss: 'Gloss',
  literal: 'Literally',
  synonyms: 'Synonyms',
  /** Read by screen readers for the "–" of a meaning without synonyms (D-227). */
  noSynonyms: 'none',
  noHints: 'Hint is not available',
};

export const EMPTY_CARD_LABELS: CardLabelsDraft = {
  translation: null,
  translationAlsoLiteral: null,
  gloss: null,
  literal: null,
  synonyms: null,
  noSynonyms: null,
  noHints: null,
};

/**
 * A language's labels, each from the language itself, else from English (`english`, the English
 * row's own), else the built-in English. Blank text counts as missing.
 */
export function resolveCardLabels(
  own: Partial<CardLabelsDraft> | undefined,
  english?: Partial<CardLabelsDraft>,
): CardLabels {
  const pick = (key: CardLabelKey) =>
    [own?.[key], english?.[key]].find((v): v is string => !!v?.trim()) ?? DEFAULT_CARD_LABELS[key];
  return Object.fromEntries(CARD_LABEL_KEYS.map((k) => [k, pick(k)])) as CardLabels;
}
