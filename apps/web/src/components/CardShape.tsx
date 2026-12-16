/**
 * The outline, fill and glow of one side of a flip card (D-252), behind what is on it. One corner is
 * cut off, like a SIM card's: at the top right on the front, so at the top left on the back, as when
 * a real card is turned over. A layer of its own: the glow follows the cut, and stays still while the
 * dots over the hints move.
 */
export function CardShape({ side }: { side: 'front' | 'back' }) {
  return (
    <>
      {/* A bigger glow and shadow, shown only while the card is lifted in its turn (D-283): fading
          a ready shadow in costs less than growing the real one, which would stutter on phones. Its
          own layer, so the shape's glow isn't drawn again on each step. */}
      <span className="card-shape card-shape__lift" data-side={side} aria-hidden="true">
        <span />
      </span>
      <span className="card-shape" data-side={side} aria-hidden="true">
        <span className="card-shape__frame" data-card-cut={side === 'front' ? 'right' : 'left'}>
          <span className="card-shape__fill" />
        </span>
      </span>
    </>
  );
}

/**
 * Over what is on a side of the card, in its shape: the shade that darkens it as it turns edge-on
 * and the sheen that slides across it (D-283, useCardTurn). Unseen when the card is still.
 */
export function CardLight({ side }: { side: 'front' | 'back' }) {
  return (
    <span className="card-light" data-side={side} aria-hidden="true">
      <span className="card-light__shade" />
      <span className="card-light__sheen" />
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
