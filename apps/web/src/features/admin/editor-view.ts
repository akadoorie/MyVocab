/**
 * The term editor follows the preview (D-153): with an answer language chosen, it shows only the
 * fields that change that card. `view` is the chosen answer language; `own` is the term's language
 * (`view === own` is the gloss card).
 * - Text, Card, Sample set, topics, synonyms, other synonyms and hints: every card shows them.
 * - A gloss: only on the card into its language.
 * - Translations into a language, and Literally in it: only on the card into that language.
 * Hidden fields stay on the page (hidden), so what is typed in them is kept.
 */
export type EditorView = { own: string; view: string };

/** A meaning's language row: the term's own (its synonyms and lists), and the chosen one. */
export const rowShown = (lang: string, { own, view }: EditorView) => lang === own || lang === view;

/** A meaning's gloss in a language. */
export const glossShown = (lang: string, { view }: EditorView) => lang === view;

/** Literally: only on translation cards, in the chosen language. */
export const literalShown = ({ own, view }: EditorView) => view !== own;
export const literalLanguageShown = (lang: string, { view }: EditorView) => lang === view;

const LANG = '([^.[\\]]+)';

/** Whether a warning points at a field shown for the chosen card (its section counts it). */
export function warningShown(path: string, v: EditorView): boolean {
  const direction = new RegExp(`^(?:glosses|translations)\\.${LANG}$`).exec(path);
  if (direction) return direction[1] === v.view;
  if (/^meanings\[\d+\]$/.test(path)) return v.view !== v.own; // nothing in any other language
  const gloss = new RegExp(`^meanings\\[\\d+\\]\\.glosses\\.${LANG}`).exec(path);
  if (gloss) return glossShown(gloss[1]!, v);
  const terms = new RegExp(`^meanings\\[\\d+\\]\\.terms\\.${LANG}`).exec(path);
  if (terms) return rowShown(terms[1]!, v);
  const literal = new RegExp(`^literal(?:SameAsTranslation)?\\.${LANG}`).exec(path);
  if (literal) return literalShown(v) && literalLanguageShown(literal[1]!, v);
  return true;
}
