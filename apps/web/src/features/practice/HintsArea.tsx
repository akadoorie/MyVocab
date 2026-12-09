import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { strings } from '../../strings';

/** The clear space the words need around the Flip button to count as not behind it. */
const FLIP_GAP_PX = 6;

/**
 * Whether the hints, scrolled to the top, are all in view with no words behind the Flip button
 * (D-231). Only words count: a short last line may sit beside Flip, and a box's empty corner may
 * pass behind it. Comparing with the button itself holds on a turned card too, where both are
 * mirrored.
 */
function allInView(area: HTMLElement, scroll: HTMLElement) {
  const hints = scroll.firstElementChild?.firstElementChild as HTMLElement | null | undefined;
  if (!hints) return true;
  const { paddingTop } = getComputedStyle(scroll);
  if (hints.offsetHeight + (parseFloat(paddingTop) || 0) > scroll.clientHeight + 1) return false;
  const flip = area
    .closest('.flip-card__face')
    ?.querySelector('.flip-card__flip')
    ?.getBoundingClientRect();
  if (!flip) return true;
  const clear = (r: DOMRect) =>
    r.bottom + FLIP_GAP_PX <= flip.top ||
    r.top >= flip.bottom + FLIP_GAP_PX ||
    r.right + FLIP_GAP_PX <= flip.left ||
    r.left >= flip.right + FLIP_GAP_PX;
  const doc = hints.ownerDocument;
  const words = doc.createTreeWalker(hints, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  if (typeof range.getClientRects !== 'function') return true; // jsdom
  while (words.nextNode()) {
    range.selectNodeContents(words.currentNode);
    if (![...range.getClientRects()].every(clear)) return false;
  }
  return true;
}

/**
 * The hints and synonyms in their own scrolling area (D-050): it takes the room left on the card
 * face and scrolls by itself when the hints are long, with a thin violet scrollbar and a soft
 * fade at its bottom edge while there is more below. The word above and the Flip button never
 * move. `locked` (under the cover) stops scrolling and hides the fade. While it can scroll, it can
 * take the keyboard's focus (named "Hints"), so the arrow keys scroll it too (D-227).
 *
 * Hints whose words are all in view and clear of the Flip button get no scrollbar, no room after the last
 * line and no fade around Flip (`data-fits`, D-231).
 *
 * Where the system's scrollbar floats over the page and hides itself (phones, some Macs), the area
 * draws its own, always there while it can scroll (`data-own-bar`, D-232).
 */
export function HintsArea({
  children,
  locked = false,
  hidden = false,
}: {
  children: ReactNode;
  locked?: boolean;
  /** Hidden from screen readers (the covered hints, until revealed). */
  hidden?: boolean;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const [more, setMore] = useState(false);
  const [scrolls, setScrolls] = useState(false);

  useLayoutEffect(() => {
    const area = areaRef.current;
    const el = scrollRef.current;
    if (!area || !el) return;
    const update = () => {
      setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
      setScrolls(el.scrollHeight > el.clientHeight + 2);
      const thumb = thumbRef.current;
      const range = el.scrollHeight - el.clientHeight;
      if (!thumb || range <= 0) return;
      const share = el.clientHeight / el.scrollHeight;
      // Clamped: iOS scrolls a little past both ends and springs back.
      const at = Math.min(1, Math.max(0, el.scrollTop / range));
      thumb.style.height = `${share * 100}%`;
      thumb.style.top = `${at * (1 - share) * 100}%`;
    };
    const fit = () => {
      // Measured as if they fit (no scrollbar taking width, at the top), so the result never
      // depends on the one before.
      const { scrollTop } = el;
      area.removeAttribute('data-own-bar');
      area.toggleAttribute('data-fits', true);
      if (scrollTop > 0) el.scrollTop = 0;
      if (!allInView(area, el)) {
        area.removeAttribute('data-fits');
        if (scrollTop > 0) el.scrollTop = scrollTop;
        // A scrollbar that takes no width is one that floats and hides itself.
        const floats = el.offsetWidth === el.clientWidth;
        const overflows = el.scrollHeight > el.clientHeight + 2;
        area.toggleAttribute('data-own-bar', !locked && overflows && floats);
      }
      update();
    };
    fit();
    void el.ownerDocument.fonts?.ready.then(fit);
    el.addEventListener('scroll', update, { passive: true });
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resized?.observe(el);
    if (el.firstElementChild) resized?.observe(el.firstElementChild);
    // Changed words can keep the same height (the admin preview changes a card in place).
    const changed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(fit);
    changed?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener('scroll', update);
      resized?.disconnect();
      changed?.disconnect();
    };
  }, [locked]);

  return (
    <div
      ref={areaRef}
      className={`hints-area ${locked ? 'is-locked' : ''} ${more && !locked ? 'has-more' : ''}`}
    >
      <div
        ref={scrollRef}
        className="hints-area__scroll"
        aria-hidden={hidden || undefined}
        {...(scrolls && !locked && !hidden
          ? { tabIndex: 0, role: 'region', 'aria-label': strings.card.hints }
          : {})}
      >
        <div>{children}</div>
      </div>
      <div className="hints-area__bar" aria-hidden="true">
        <span ref={thumbRef} />
      </div>
    </div>
  );
}
