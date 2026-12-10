import { useLayoutEffect, useRef } from 'react';
import { DUST_MS, motionOK, playDust, type Dust } from './dust';
import { settle } from './use-swipe-away';

/** The list closes up once most of the dust is gone, so it doesn't land on the next card's text. */
const CLOSE_AT = 0.68;
const MOVE_MS = 260;
const MOVE_ID = 'removal-move';

/** Changes the list's layout and slides the other cards from where they were to their new places. */
function reflow(li: HTMLElement, change: () => void) {
  const others = [...(li.parentElement?.children ?? [])].filter((c) => c !== li);
  const before = others.map((c) => c.getBoundingClientRect());
  for (const c of others)
    for (const a of c.getAnimations?.() ?? []) if (a.id === MOVE_ID) a.cancel();
  change();
  if (!motionOK()) return;
  others.forEach((c, i) => {
    const was = before[i]!;
    const is = c.getBoundingClientRect();
    const seen = (r: DOMRect) => r.bottom > 0 && r.top < window.innerHeight;
    const dx = was.left - is.left;
    const dy = was.top - is.top;
    if ((!dx && !dy) || was.height === 0 || is.height === 0 || (!seen(was) && !seen(is))) return;
    c.animate?.([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], {
      duration: MOVE_MS,
      easing: 'cubic-bezier(0.3, 0, 0.2, 1)',
      id: MOVE_ID,
    });
  });
}

/**
 * A card that came back is where it was, so the page stays put; only if it is under the stuck switch
 * or mostly below the screen does the page scroll, as far as needed (`.removable`'s scroll margins).
 * Of rows that come back together, only the first does it.
 */
let brought = false;
function bringIntoView(li: HTMLElement) {
  if (brought) return;
  brought = true;
  queueMicrotask(() => (brought = false));
  const r = li.getBoundingClientRect();
  const s = getComputedStyle(li);
  const above = r.top - (parseFloat(s.scrollMarginTop) || 0);
  const below = r.bottom + (parseFloat(s.scrollMarginBottom) || 0) - window.innerHeight;
  const mostlyBelow = r.top + r.height / 2 > window.innerHeight;
  const by = above < 0 ? above : mostlyBelow ? Math.min(above, below) : 0;
  if (by) window.scrollBy(0, by);
}

/** The button that removes it. A flip card has a bookmark on each face, and the hidden one is inert. */
const buttonOf = (li: HTMLElement) =>
  [...li.querySelectorAll<HTMLElement>('.bookmark, [data-removes]')].find(
    (b) => !b.parentElement?.closest('[inert]'),
  );

/** Off the screen there is nothing to see turn to dust (many rows can be removed together, D-241). */
const onScreen = (li: HTMLElement) => {
  const r = li.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight;
};

/**
 * An item of a list that can be removed: a saved card (D-234), a known term (D-241). When `removed` turns on, the card turns to dust and the list closes
 * up; when it turns off (Undo), the list opens at the same place and the dust rebuilds the card.
 * Undo during the dust turns it around. A row that was swiped (D-240) turns to dust where it was let
 * go. With reduced motion the card fades out and in.
 */
export function useDust(removed: boolean) {
  const ref = useRef<HTMLLIElement>(null);
  const was = useRef<boolean | null>(null);
  const dust = useRef<Dust | null>(null);

  useLayoutEffect(() => {
    const li = ref.current;
    if (!li) return;
    const first = was.current === null;
    if (was.current === removed) return;
    was.current = removed;
    const close = () => {
      if (li.style.display !== 'none') reflow(li, () => (li.style.display = 'none'));
      settle(li); // swiped away (D-240): it comes back to its own place
    };
    const show = () => {
      li.style.opacity = '';
      li.inert = false;
      settle(li, true); // rebuilt where it was swiped to: it slides back
    };
    const ended = (gone: boolean) => {
      dust.current = null;
      if (gone) return close();
      show();
      // The keyboard's focus was on Undo, which is gone: it goes to the card that came back.
      if (document.activeElement === document.body) buttonOf(li)?.focus({ preventScroll: true });
    };
    const onTime = (time: number, forward: boolean) => {
      if (forward && time > CLOSE_AT) close();
    };
    const play = (way: 'forward' | 'back') => {
      const r = (buttonOf(li) ?? li).getBoundingClientRect();
      const origin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return playDust(li, origin, way, onTime, ended);
    };

    if (first) {
      // Removed before it was drawn here (the other view, a filter): not there.
      if (removed) {
        li.style.display = 'none';
        li.style.opacity = '0';
        li.inert = true;
      }
      return;
    }
    if (removed) {
      if (dust.current) return dust.current.forward();
      if (motionOK() && onScreen(li)) dust.current = play('forward');
      // Off the screen it goes unseen, and leaves its place with the others.
      const fade = dust.current
        ? undefined
        : li.animate?.([{ opacity: 1 }, { opacity: 0 }], motionOK() ? DUST_MS * CLOSE_AT : 180);
      li.style.opacity = '0';
      li.inert = true;
      if (dust.current) return;
      if (fade) void fade.finished.then(() => was.current && close(), close);
      else close();
      return;
    }
    if (li.style.display === 'none') {
      reflow(li, () => (li.style.display = ''));
      bringIntoView(li);
    }
    if (dust.current) return dust.current.back();
    li.inert = false; // an inert card has no button to start from
    if (motionOK() && onScreen(li)) dust.current = playRebuilt(li, play);
    if (dust.current) {
      li.inert = true;
      return;
    }
    li.animate?.([{ opacity: 0 }, { opacity: 1 }], 180);
    ended(false);
  }, [removed]);

  useLayoutEffect(
    () => () => {
      dust.current?.stop();
      dust.current = null;
    },
    [],
  );

  return ref;
}

/** The picture is taken from the card itself, so it must not be see-through for that moment. */
function playRebuilt(li: HTMLElement, play: (way: 'back') => Dust | null): Dust | null {
  li.style.opacity = '';
  const dust = play('back');
  if (dust) li.style.opacity = '0';
  return dust;
}
