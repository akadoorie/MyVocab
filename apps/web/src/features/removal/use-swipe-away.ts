import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { motionOK } from './dust';

/** Let go past this part of the row's width, the card is removed; before it, the row slides back. */
const AWAY_PART = 1 / 3;
/** Movement (px) before deciding between a sideways swipe and a scroll or a tap (as in a practice). */
const SLOP = 10;
const BACK_MS = 200;

/** How far the row is pulled: it moves, and `.swipe-away` fills the room it leaves. */
function pull(el: HTMLElement, px: number) {
  el.style.transform = px ? `translateX(${-px}px)` : '';
  el.style.setProperty('--pull', `${px}px`);
}

/** Puts a pulled row back in its place: at once, or sliding. */
export function settle(el: HTMLElement, slide = false) {
  const from = el.style.transform;
  pull(el, 0);
  delete el.dataset.away;
  if (slide && from && motionOK())
    el.animate?.([{ transform: from }, { transform: 'none' }], {
      duration: BACK_MS,
      easing: 'ease-out',
    });
}

/**
 * A row swiped left is removed (a saved card, D-240; a known term, D-241), in Hebrew too, like the swipes of a practice
 * (a swipe right from the edge is the iPhone's Back). The row follows the finger and stays where it
 * was let go, so it turns to dust there. Touch only; a mostly vertical drag is left to the page; the
 * click that ends a swipe is swallowed. With reduced motion the row doesn't follow.
 */
export function useSwipeAway(ref: RefObject<HTMLElement | null>, onAway: () => void) {
  const latest = useRef(onAway);
  useLayoutEffect(() => {
    latest.current = onAway;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start: { x: number; y: number; id: number } | null = null;
    let mode: 'pending' | 'drag' | 'ignore' = 'pending';
    let px = 0;

    const swallowClick = () => {
      const stop = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      el.addEventListener('click', stop, { capture: true, once: true });
      // If no click follows, don't swallow a later real tap.
      window.setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 400);
    };
    const isAway = () => px >= el.offsetWidth * AWAY_PART && px > SLOP;

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || start) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      mode = 'pending';
      px = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id || mode === 'ignore') return;
      const x = e.clientX - start.x;
      const y = e.clientY - start.y;
      if (mode === 'pending') {
        if (Math.abs(x) < SLOP && Math.abs(y) < SLOP) return;
        if (Math.abs(x) <= Math.abs(y) * 1.2) {
          mode = 'ignore';
          return;
        }
        mode = 'drag';
        el.setPointerCapture?.(e.pointerId);
      }
      px = Math.max(0, -x); // only to the left
      if (!motionOK()) return;
      pull(el, px);
      el.dataset.away = String(isAway());
    };
    const onEnd = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      if (mode !== 'drag') return;
      swallowClick();
      if (e.type === 'pointerup' && isAway()) latest.current();
      else settle(el, true);
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onEnd);
    el.addEventListener('pointercancel', onEnd);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onEnd);
      el.removeEventListener('pointercancel', onEnd);
    };
  }, [ref]);
}
