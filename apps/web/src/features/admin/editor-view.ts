/**
 * The term editor follows the preview (D-153, D-154): every field it shows changes the card the
 * preview shows, as it is typed. `view` is the chosen back language; `own` is the term's language
 * (`view === own` is the gloss card).
 * - Text, Card, Sample set, topics: always (the card's front, the "who plays it" line).
 * - A gloss: only on the card into its language.
 * - Translations into a language: only on the card into that language.
 * - A meaning is on a card only with something in its language (a translation or a gloss; on the
 *   gloss card, the gloss). Until then it shows only the fields that can put it there; its
 *   synonyms, hints and other synonyms show once it is on the card.
 * - Literally: only on a translation card that is ready, in its language.
 * Hidden fields stay on the page (hidden), so what is typed in them is kept.
 */
export type EditorView = { own: string; view: string };

/** A meaning's gloss in a language. */
export const glossShown = (lang: string, { view }: EditorView) => lang === view;

/** The own-language row's synonyms, hints and other synonyms (every card's front shows them). */
export const listsShown = (onCard: boolean) => onCard;

/** Literally: only on a translation card that is ready, in the chosen language. */
export const literalShown = ({ own, view }: EditorView, ready: boolean) => view !== own && ready;
