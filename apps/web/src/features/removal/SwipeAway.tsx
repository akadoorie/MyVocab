import type { ReactNode } from 'react';

/**
 * Uncovered beside a row (`.swipe-row`) that is swiped to the left (D-240, D-241): what letting go
 * does. Red where something is removed; `gentle` where nothing is lost.
 */
export function SwipeAway({
  icon,
  text,
  gentle = false,
}: {
  icon: ReactNode;
  text: string;
  gentle?: boolean;
}) {
  return (
    <div className={`swipe-away ${gentle ? 'swipe-away--gentle' : ''}`} aria-hidden="true">
      <span className="h-4 w-4 shrink-0">{icon}</span>
      {text}
    </div>
  );
}
