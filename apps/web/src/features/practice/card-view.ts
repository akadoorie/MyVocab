import type { CardDirection, ReadyCard } from '@myvocab/core';

/**
 * A card as the screens draw it: the ready card from the server, its direction (sent once per
 * practice, PRD §12.1) and, for a signed-in learner, whether it is saved (FR-L80).
 */
export type CardView = ReadyCard & { direction: CardDirection; saved?: boolean };

/** Attaches a practice's direction to each of its cards. */
export function withDirection<C extends ReadyCard & { saved?: boolean }>(
  cards: readonly C[],
  direction: CardDirection,
): CardView[] {
  return cards.map((card) => ({ ...card, direction }));
}

/** The bookmark's look on a card (FR-L80–83). */
export type BookmarkState = 'saved' | 'unsaved' | 'guest' | 'paused';
