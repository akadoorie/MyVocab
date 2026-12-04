/**
 * The term editor follows the preview (D-153, D-154): every field it shows changes the card the
 * preview shows, as it is typed. `view` is the chosen answer language; `own` is the term's language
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

/** A meaning's language row; `onCard`: the meaning is on the chosen card (unsaved edits included). */
export const rowShown = (lang: string, v: EditorView, onCard: boolean) =>
  lang === v.view || (onCard && lang === v.own);

/** A meaning's gloss in a language. */
export const glossShown = (lang: string, { view }: EditorView) => lang === view;

/** The own-language row's synonyms, hints and other synonyms (every card's front shows them). */
export const listsShown = (onCard: boolean) => onCard;

/** A meaning's term (a translation, or a synonym in the own language): its row and its link. */
export const termShown = (lang: string, v: EditorView, onCard: boolean) =>
  lang === v.own ? listsShown(onCard) : lang === v.view;

/** Literally: only on a translation card that is ready, in the chosen language. */
export const literalShown = ({ own, view }: EditorView, ready: boolean) => view !== own && ready;
export const literalLanguageShown = (lang: string, { view }: EditorView) => lang === view;

const LANG = '([^.[\\]]+)';

/**
 * Whether a warning points at a field shown for the chosen card (its section counts it).
 * `onCard(i)`: meaning i is on the card; `ready`: the card exists.
 */
export function warningShown(
  path: string,
  v: EditorView,
  onCard: (index: number) => boolean,
  ready: boolean,
): boolean {
  const direction = new RegExp(`^(?:glosses|translations)\\.${LANG}$`).exec(path);
  if (direction) return direction[1] === v.view;
  if (/^meanings\[\d+\]$/.test(path)) return v.view !== v.own; // nothing in any other language
  const meaning = /^meanings\[(\d+)\]\.(\w+)(?:\.([^.[\]]+))?/.exec(path);
  if (meaning) {
    const [, index, field, lang] = meaning;
    const on = onCard(Number(index));
    if (field === 'glosses') return glossShown(lang ?? '', v);
    if (field === 'terms') return termShown(lang ?? '', v, on);
    return listsShown(on); // hints, other synonyms
  }
  const literal = new RegExp(`^literal(?:SameAsTranslation)?\\.${LANG}`).exec(path);
  if (literal) return literalShown(v, ready) && literalLanguageShown(literal[1]!, v);
  return true;
}
