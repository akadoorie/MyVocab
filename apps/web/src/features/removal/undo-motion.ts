import { UNDO_MS } from '../../lib/undo';
import { motionOK } from './dust';

/** The way from the row to its place: it shows on the row, waits a moment, and goes. */
const TRAVEL_MS = 750;
const PUMP_MS = 550;
/** The last pumps start this long before Undo is over. */
const LAST_MS = 1700;

const PUMP: Keyframe[] = [
  { transform: 'none', boxShadow: '0 0 0 0 rgba(139, 108, 255, 0)' },
  { transform: 'scale(1.14)', boxShadow: '0 0 0 7px rgba(139, 108, 255, 0.28)', offset: 0.4 },
  { transform: 'none', boxShadow: '0 0 0 0 rgba(139, 108, 255, 0)' },
];

/** From the middle of the removed row to the bar's own place; null if the row can't be seen. */
function wayFrom(row: HTMLElement, bar: HTMLElement) {
  const r = row.getBoundingClientRect();
  const b = bar.getBoundingClientRect();
  if (r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight) return null;
  // Not lower than the top of a tall card, and never off the screen.
  const middle = Math.min(r.top + Math.min(r.height / 2, 60), window.innerHeight - b.height);
  const list = row.parentElement?.clientWidth ?? 0;
  // A row is as wide as the list: straight up, also when it was swiped. A card of a grid: from it.
  const x = row.offsetWidth >= list - 1 ? 0 : r.left + r.width / 2 - (b.left + b.width / 2);
  return { x, y: middle - (b.top + b.height / 2) };
}

/**
 * So that Undo isn't missed (D-243): it starts on the row that was removed, where the eyes are, moves
 * to its place and pumps once there, then twice near the end. Without a row (several were removed
 * together, with a button beside it) it only pumps. Nothing moves with reduced motion. Returns what
 * stops it.
 */
export function moveUndo(
  bar: HTMLElement,
  button: HTMLElement,
  row: HTMLElement | null,
  until: number,
): () => void {
  if (!motionOK() || typeof bar.animate !== 'function') return () => undefined;
  const running: Animation[] = [];
  const pump = (delay: number, iterations: number) =>
    running.push(
      button.animate(PUMP, { duration: PUMP_MS, delay, iterations, easing: 'ease-in-out' }),
    );
  const left = until - Date.now();

  // An earlier removal, shown again after the last one's Undo, is already in its place.
  if (left > UNDO_MS - 500) {
    const way = row && wayFrom(row, bar);
    if (way) {
      const at = `translate(${way.x}px, ${way.y}px)`;
      running.push(
        bar.animate(
          [
            { transform: `${at} scale(0.8)`, opacity: 0 },
            { transform: `${at} scale(1.06)`, opacity: 1, offset: 0.3 },
            {
              transform: `${at} scale(1.06)`,
              offset: 0.42,
              easing: 'cubic-bezier(0.3, 0, 0.2, 1)',
            },
            { transform: 'none', opacity: 1 },
          ],
          { duration: TRAVEL_MS },
        ),
      );
    }
    pump(way ? TRAVEL_MS : 0, 1);
  }
  if (left > LAST_MS) pump(left - LAST_MS, 2);
  return () => running.forEach((a) => a.cancel());
}
