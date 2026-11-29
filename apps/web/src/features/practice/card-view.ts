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

/**
 * A card's back as one line (lists: known terms, saved cards): each meaning's translations, or its
 * explanation when it has none; numbered when there are two or more meanings.
 */
export function backText(card: Pick<CardView, 'back'>): string {
  const parts = card.back.meanings
    .map((m) =>
      card.back.kind === 'translation' && m.translations.length > 0
        ? m.translations.join(', ')
        : (m.explanation ?? ''),
    )
    .filter((p) => p.length > 0);
  if (parts.length === 0) return '—';
  return parts.length > 1 ? parts.map((p, i) => `${i + 1}. ${p}`).join('; ') : (parts[0] ?? '—');
}
