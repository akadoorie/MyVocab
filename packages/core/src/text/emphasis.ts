/**
 * Bold words in hints (D-143): `**word**` makes "word" bold. Nothing else is read as formatting:
 * the text stays plain text, and the screens draw the parts with their own elements.
 */

export const BOLD_MARK = '**';

export type EmphasisPart = { text: string; bold: boolean };

/**
 * The text in plain and bold parts, in order. Text between a pair of `**` is bold. With an
 * odd number of marks (refused when saving, see `emphasisIssue`) the text is shown as typed.
 */
export function parseEmphasis(text: string): EmphasisPart[] {
  const pieces = text.split(BOLD_MARK);
  if (pieces.length % 2 === 0) return text ? [{ text, bold: false }] : [];
  return pieces
    .map((piece, i) => ({ text: piece, bold: i % 2 === 1 }))
    .filter((part) => part.text.length > 0);
}

/** Why a text's bold marks are wrong, or null: they must come in pairs, around some text. */
export function emphasisIssue(text: string): string | null {
  const pieces = text.split(BOLD_MARK);
  if (pieces.length === 1) return null;
  const paired = pieces.length % 2 === 1;
  const empty = pieces.some((piece, i) => i % 2 === 1 && piece.trim().length === 0);
  return paired && !empty
    ? null
    : `Bold marks come in pairs around some words: ${BOLD_MARK}word${BOLD_MARK}`;
}
