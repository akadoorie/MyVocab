import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * The card's turn (D-283): it rises a little as it turns, its shadow growing, and lands a few degrees
 * past flat before it settles; each face darkens as it goes edge-on, and a faint sheen slides across
 * it. The term flying into its chip (D-162) takes the same time and curve.
 */
export const TURN_MS = 600;
export const TURN_EASING = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
/** How much bigger the card is halfway through, and how far past flat it lands, in degrees. */
const LIFT_SCALE = 1.045;
const LIFT_Y = '-6px';
const OVERSHOOT = 7;
/** How dark a face gets edge-on. */
const SHADE = 0.55;

/** Skipped for "reduce motion" (and where it can't be detected, e.g. tests): the faces cross-fade. */
const motionAllowed = () =>
  window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;

/**
 * Plays the turn when `side` changes on the same card (`cardKey`); a new card shows its side at
 * once. The card's resting angle stays in CSS: the animation only fills the time between the two.
 * Inside `box`: the turning element is marked `data-card-turn`, and each face has its CardShape
 * (the lifted shadow) and its CardLight (the shade and the sheen).
 */
export function useCardTurn(props: {
  enabled: boolean;
  side: 'front' | 'back';
  cardKey: string;
  box: RefObject<HTMLElement | null>;
}) {
  const { enabled, side, cardKey, box } = props;
  const last = useRef({ side, cardKey });
  /** Where a turn was when a new one cut it short: its angle (as a matrix) and how far it had got. */
  const cut = useRef<{ transform: string; done: number } | null>(null);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { side, cardKey };
    const cutAt = cut.current;
    cut.current = null;
    if (!enabled || before.side === side || before.cardKey !== cardKey || !motionAllowed()) return;
    const root = box.current;
    const inner = root?.querySelector<HTMLElement>('[data-card-turn]');
    if (!root || !inner || typeof inner.animate !== 'function') return;
    const toBack = side === 'back';
    const from = toBack ? 0 : 180;
    const to = toBack ? 180 : 0;
    /** On a cut: keeps where the turn is, for the next one to start from there. */
    const keep = (turn: Animation | undefined) => {
      const done = turn?.effect?.getComputedTiming().progress;
      if (turn?.playState === 'running' && typeof done === 'number') {
        cut.current = { transform: getComputedStyle(inner).transform, done };
      }
    };
    if (cutAt) {
      // Flipped again mid-turn: the card turns back from where it is, as far as it had come, with no
      // second lift (no jump to the end first, no queued spins).
      const back = inner.animate(
        [{ transform: cutAt.transform }, { transform: `rotateY(${to}deg)` }],
        { duration: TURN_MS * Math.max(0.3, cutAt.done), easing: TURN_EASING },
      );
      return () => {
        keep(back);
        back.cancel();
      };
    }
    const timing = { duration: TURN_MS, easing: TURN_EASING };
    const part = (name: string, face: 'front' | 'back') =>
      root.querySelector<HTMLElement>(`.card-light[data-side='${face}'] .card-light__${name}`);
    const leaving = toBack ? 'front' : 'back';
    const arriving = toBack ? 'back' : 'front';
    const run: (Animation | undefined)[] = [
      inner.animate(
        [
          { offset: 0, transform: `rotateY(${from}deg)` },
          {
            offset: 0.5,
            transform: `translateY(${LIFT_Y}) rotateY(${(from + to) / 2}deg) scale(${LIFT_SCALE})`,
          },
          {
            offset: 0.8,
            transform: `rotateY(${to + (toBack ? OVERSHOOT : -OVERSHOOT)}deg) scale(1.01)`,
          },
          { offset: 1, transform: `rotateY(${to}deg)` },
        ],
        timing,
      ),
      ...[...root.querySelectorAll<HTMLElement>('.card-shape__lift')].map((lift) =>
        lift.animate([{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], timing),
      ),
      part('shade', leaving)?.animate(
        [{ opacity: 0 }, { opacity: SHADE, offset: 0.5 }, { opacity: SHADE }],
        timing,
      ),
      part('shade', arriving)?.animate(
        [{ opacity: SHADE }, { opacity: SHADE, offset: 0.5 }, { opacity: 0 }],
        timing,
      ),
      sweep(part('sheen', leaving), 0, 0.5, timing),
      sweep(part('sheen', arriving), 0.5, 1, timing),
    ];
    return () => {
      keep(run[0]);
      run.forEach((a) => a?.cancel());
    };
  }, [enabled, side, cardKey, box]);
}

/** The sheen crosses its face between `start` and `end` (shares of the turn), brightest halfway. */
function sweep(
  el: HTMLElement | null,
  start: number,
  end: number,
  timing: KeyframeAnimationOptions,
) {
  return el?.animate(
    [
      { offset: 0, opacity: 0, transform: 'translateX(-100%) skewX(-15deg)' },
      { offset: start, opacity: 0, transform: 'translateX(-100%) skewX(-15deg)' },
      { offset: (start + end) / 2, opacity: 1 },
      { offset: end, opacity: 0, transform: 'translateX(170%) skewX(-15deg)' },
      { offset: 1, opacity: 0, transform: 'translateX(170%) skewX(-15deg)' },
    ],
    timing,
  );
}
