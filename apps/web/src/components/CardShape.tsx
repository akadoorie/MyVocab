/**
 * The outline, fill and glow of one side of a flip card (D-252), behind what is on it. One corner is
 * cut off, like a SIM card's: at the top right on the front, so at the top left on the back, as when
 * a real card is turned over. A layer of its own: the glow follows the cut, and stays still while the
 * dots over the hints move.
 */
export function CardShape({ side }: { side: 'front' | 'back' }) {
  return (
    <span className="card-shape" data-side={side} aria-hidden="true">
      <span className="card-shape__frame" data-card-cut={side === 'front' ? 'right' : 'left'}>
        <span className="card-shape__fill" />
      </span>
    </span>
  );
}

/** "EN → HE" on a side of the card, that side's language bright and the other one faint (D-252). */
export function DirectionLabel({
  from,
  to,
  side,
}: {
  from: string;
  to: string;
  side: 'front' | 'back';
}) {
  const look = (lit: boolean) => (lit ? 'text-text' : 'opacity-70');
  return (
    <span>
      <span className={look(side === 'front')}>{from.toUpperCase()}</span>
      <span className="opacity-70"> → </span>
      <span className={look(side === 'back')}>{to.toUpperCase()}</span>
    </span>
  );
}
