import { createContext, useContext, type MouseEvent } from 'react';

/**
 * The parts of a card that come from a field of the term editor (D-242): the term, each meaning on
 * the card (by its place on it), and Literally. Only the term editor provides this: the part of the
 * focused field is outlined on its card, and a click on a part goes to its field. Everywhere else
 * `useCardPart` gives nothing, so the card is drawn exactly as without it.
 */
export type CardPart =
  | 'text'
  | 'literal'
  | `${number}.terms`
  | `${number}.gloss`
  | `${number}.synonyms`
  | `${number}.hints`;

export type CardPartLink = {
  /** The part of the field being edited, if it is on the card. */
  lit: CardPart | null;
  onPick: (part: CardPart) => void;
};

const CardPartContext = createContext<CardPartLink | null>(null);
export const CardPartProvider = CardPartContext.Provider;

/** The props that make an element one of those parts; none outside the term editor. */
export function useCardPart(): (part: CardPart) => object {
  const link = useContext(CardPartContext);
  return (part) =>
    link
      ? {
          'data-card-part': part,
          'data-lit': link.lit === part || undefined,
          onClick: (e: MouseEvent) => {
            // Not a tap on the hints, which covers them.
            e.stopPropagation();
            link.onPick(part);
          },
        }
      : {};
}
