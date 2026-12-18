import type { CardBackKind, ReadyCard } from './types';

/**
 * A ready card as stored in `term_cards.card` (D-296): without the term's ID (the row's `term_id`)
 * and without empty or "no" values, which are most of a card's bytes. `readStoredCard` fills them
 * back in, so a card is the same everywhere after reading.
 */
export type StoredCard = {
  multipleMeanings?: true;
  front: { text: string };
  back: {
    kind: CardBackKind;
    meanings: { translations?: string[]; gloss?: string }[];
    literal?: string[];
    literalSameAsTranslation?: true;
  };
  extras: { hints?: string[]; synonyms?: string[] }[];
};

const some = (list: readonly string[]) => (list.length > 0 ? [...list] : undefined);

/** The card to store: the ready card without its ID and empty values. */
export function storedCard(card: ReadyCard): StoredCard {
  return JSON.parse(
    JSON.stringify({
      multipleMeanings: card.multipleMeanings || undefined,
      front: { text: card.front.text },
      back: {
        kind: card.back.kind,
        meanings: card.back.meanings.map((m) => ({
          translations: some(m.translations),
          gloss: m.gloss ?? undefined,
        })),
        literal: some(card.back.literal),
        literalSameAsTranslation: card.back.literalSameAsTranslation || undefined,
      },
      extras: card.extras.map((e) => ({ hints: some(e.hints), synonyms: some(e.synonyms) })),
    }),
  ) as StoredCard;
}

/**
 * A stored card read back as the ready card. Also reads a card stored whole (before D-296): its
 * values are kept as they are.
 */
export function readStoredCard(json: string, termId: string): ReadyCard {
  const c = JSON.parse(json) as StoredCard;
  return {
    termId,
    multipleMeanings: c.multipleMeanings === true,
    front: { text: c.front.text },
    back: {
      kind: c.back.kind,
      meanings: c.back.meanings.map((m) => ({
        translations: m.translations ?? [],
        gloss: m.gloss ?? null,
      })),
      literal: c.back.literal ?? [],
      literalSameAsTranslation: c.back.literalSameAsTranslation === true,
    },
    extras: c.extras.map((e) => ({ hints: e.hints ?? [], synonyms: e.synonyms ?? [] })),
  };
}
