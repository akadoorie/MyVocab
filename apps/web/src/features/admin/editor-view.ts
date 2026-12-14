/**
 * The term editor follows the preview (D-153, D-154): every field it shows changes the card the
 * preview shows, as it is typed. `view` is the chosen back language; `own` is the term's language
 * (`view === own` is the gloss card).
 * - Text, Card, Sample set, topics: always (the card's front, the "who plays it" line).
 * - A gloss: only on the card into its language.
 * - Translations into a language: only on the card into that language.
 * - A meaning's synonyms, other synonyms and hints: on every tab (they are on every card it is on),
 *   also before the meaning is on the chosen card, so the page doesn't change as a translation is
 *   typed (D-273).
 * - Literally: only on a translation card that is ready, in its language.
 * Hidden fields stay on the page (hidden), so what is typed in them is kept.
 */
export type EditorView = { own: string; view: string };

/** A meaning's gloss in a language. */
export const glossShown = (lang: string, { view }: EditorView) => lang === view;

/** Literally: only on a translation card that is ready, in the chosen language. */
export const literalShown = ({ own, view }: EditorView, ready: boolean) => view !== own && ready;
