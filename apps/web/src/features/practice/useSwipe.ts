import { useCallback, useLayoutEffect, useRef } from 'react';

/** How far (px) a release must travel to count, or a shorter quick flick. */
const DISTANCE = 70;
const FLICK_DISTANCE = 30;
const FLICK_SPEED = 0.5; // px per ms
/** Movement (px) before deciding between a horizontal swipe and a vertical drag or a tap. */
const SLOP = 10;
const SLIDE_MS = 180;
/** A blocked swipe (D-168): how far the pull lights the edge fully, how much it squeezes the card. */
const GLOW_FULL_PX = 120;
const SQUEEZE = 0.03;
/** The "no" shake after letting go of a blocked swipe: back to the middle, then fading wiggles. */
const SHAKE_MS = 520;
const SHAKE: Keyframe[] = [
  { transform: 'none', offset: 0.3 },
  { transform: 'translateX(-9px)', offset: 0.45 },
  { transform: 'translateX(7px)', offset: 0.6 },
  { transform: 'translateX(-4px)', offset: 0.75 },
  { transform: 'translateX(2px)', offset: 0.88 },
  { transform: 'none' },
];

export type SwipeOptions = {
  /** Swipe left (Next; Back on right-to-left pages) is allowed right now. */
  canLeft: boolean;
  /** Swipe right (Back; Next on right-to-left pages) is allowed right now. */
  canRight: boolean;
  onLeft: () => void;
  onRight: () => void;
  /** Off while a dialog is open. */
  enabled: boolean;
  /** False with "reduce motion": no follow or slide, the action just happens. */
  animate: boolean;
  /** A swipe the way that isn't allowed was let go (D-168): the buttons that are on nudge. */
  onBlocked?: () => void;
};

/**
 * Touch swipes on the practice card (PRD FR-L29b): left = Next, right = Back (the caller mirrors
 * them on right-to-left pages, D-080). The card follows the
 * finger (only a little, with resistance, when that way isn't allowed), then slides out or springs
 * back. A pull the way that isn't allowed lights the far edge and squeezes the card a little; letting
 * go shakes it "no" and calls `onBlocked` (D-168). Mouse and pen are ignored; a mostly vertical drag is left to the page; the click that ends
 * a swipe is swallowed so it doesn't also flip the card. Returns a ref for the element that moves.
 */
export function useSwipe(options: SwipeOptions) {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  return useCallback((el: HTMLElement | null) => {
    if (!el) return;
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let mode: 'pending' | 'drag' | 'ignore' = 'pending';
    let dx = 0;

    const setPose = (x: number, transition: string, squeeze = 0) => {
      el.style.transition = transition;
      el.style.transform =
        x === 0 && squeeze === 0
          ? ''
          : `translateX(${x}px) rotate(${x / 30}deg)${squeeze ? ` scaleX(${1 - squeeze})` : ''}`;
    };
    // The light on the edge pulled away from (D-168): one layer per side over the card, made once.
    const glows: Partial<Record<'left' | 'right', HTMLElement>> = {};
    const glow = (side: 'left' | 'right') => {
      let layer = glows[side];
      if (!layer) {
        layer = el.ownerDocument.createElement('span');
        layer.className = `swipe-edge swipe-edge--${side}`;
        layer.setAttribute('aria-hidden', 'true');
        el.appendChild(layer);
        glows[side] = layer;
      }
      return layer;
    };
    const setGlow = (side: 'left' | 'right' | null, strength: number, transition = 'none') => {
      for (const s of ['left', 'right'] as const) {
        const layer = glows[s] ?? (s === side ? glow(s) : null);
        if (!layer) continue;
        layer.style.transition = transition;
        layer.style.opacity = s === side ? String(strength) : '0';
      }
    };
    const swallowClick = () => {
      const stop = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      el.addEventListener('click', stop, { capture: true, once: true });
      // If no click follows (e.g. the finger left the card), don't swallow a later real tap.
      window.setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 400);
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' || !latest.current.enabled || start) return;
      start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
      mode = 'pending';
      dx = 0;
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
      dx = x;
      const { canLeft, canRight, animate } = latest.current;
      if (!animate) return;
      const allowed = dx < 0 ? canLeft : canRight;
      if (allowed) {
        setGlow(null, 0);
        el.style.transformOrigin = '';
        return setPose(dx, 'none');
      }
      // Blocked: the card follows only a little; the edge it is pulled away from lights up and the
      // card squeezes toward it, more the further the pull (like a list pulled past its end).
      const strength = Math.min(1, Math.abs(dx) / GLOW_FULL_PX);
      el.style.transformOrigin = dx < 0 ? '100% 50%' : '0% 50%';
      setGlow(dx < 0 ? 'right' : 'left', strength);
      setPose(dx * 0.2, 'none', SQUEEZE * strength);
    };
    const onEnd = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dragged = mode === 'drag';
      const elapsed = Math.max(1, e.timeStamp - start.t);
      start = null;
      if (!dragged) return;
      swallowClick();
      const { canLeft, canRight, onLeft, onRight, animate } = latest.current;
      const left = dx < 0;
      const allowed = left ? canLeft : canRight;
      const far = Math.abs(dx) >= DISTANCE;
      const flick = Math.abs(dx) >= FLICK_DISTANCE && Math.abs(dx) / elapsed >= FLICK_SPEED;
      const go = e.type === 'pointerup' && allowed && (far || flick);
      if (!go) {
        const blocked = e.type === 'pointerup' && !allowed && Math.abs(dx) >= FLICK_DISTANCE;
        if (animate) {
          setGlow(null, 0, 'opacity 450ms ease-out');
          const from = el.style.transform || 'none';
          setPose(0, blocked ? 'none' : 'transform 200ms ease-out');
          // Let go of a blocked swipe: back to the middle with a short "no" shake (D-168).
          if (blocked && typeof el.animate === 'function')
            el.animate([{ transform: from }, ...SHAKE], { duration: SHAKE_MS, easing: 'ease-out' })
              .finished.then(() => (el.style.transformOrigin = ''))
              .catch(() => undefined);
          else el.style.transformOrigin = '';
        }
        if (blocked) latest.current.onBlocked?.();
        return;
      }
      const run = left ? onLeft : onRight;
      if (!animate) return run();
      // Slide out, then move on; the next card mounts fresh (and rises in).
      const out = (left ? -1 : 1) * window.innerWidth * 1.1;
      setPose(out, `transform ${SLIDE_MS}ms ease-in`);
      window.setTimeout(() => {
        run();
        setPose(0, 'none'); // in case the same element stays (nothing changed)
      }, SLIDE_MS);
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
  }, []);
}
