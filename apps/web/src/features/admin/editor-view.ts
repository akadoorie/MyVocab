/**
 * The term editor follows the preview (D-153, D-154, D-293): every field it shows changes the card the
 * preview shows, as it is typed. `view` is the chosen language (the language switch); `own` is the
 * term's language (`view === own` is the gloss card).
 * - Text, Card, Sample set, topics: always (the card's front, the "who plays it" line).
 * - A meaning's top part, the term's own language: its gloss, synonyms, other synonyms and hints,
 *   always, the same whatever language is chosen (D-293).
 * - Its lower part, the chosen language: translations and gloss; none on the gloss card.
 * - Literally: only on a translation card that is ready, in its language.
 * Hidden fields stay on the page (hidden), so what is typed in them is kept.
 */
export type EditorView = { own: string; view: string };

/** Literally: only on a translation card that is ready, in the chosen language. */
export const literalShown = ({ own, view }: EditorView, ready: boolean) => view !== own && ready;
