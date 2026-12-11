import type { CSSProperties, ReactNode } from 'react';

/**
 * A card on a small deck: the edges of the cards under it show below it. The room for all `room`
 * edges is kept, so nothing under the deck moves when it gets thicker or thinner.
 */
export function Deck({
  edges,
  room = edges,
  className = '',
  children,
}: {
  edges: number;
  room?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`deck ${className}`}
      data-edges={edges}
      style={{ '--room': room } as CSSProperties}
    >
      {/* From the bottom of the deck up, so each edge lies over the next. */}
      {Array.from({ length: room }, (_, i) => room - i).map((k) => (
        <span
          key={k}
          aria-hidden="true"
          className="deck__edge"
          data-in={k <= edges}
          style={{ '--k': k } as CSSProperties}
        />
      ))}
      {children}
    </div>
  );
}
