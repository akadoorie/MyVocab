import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The practice card on the phone the preview stands for (the E2E phone, 390×844): 358×563 px. The
 * frame is as wide as the card; the card's width-based font sizes are at their phone minimum at
 * both 358 and 390 px, so it looks exactly as on that phone.
 */
export const PHONE_CARD_WIDTH = 358;
export const PHONE_CARD_HEIGHT = 563;

const scrolls = (el: Element) => {
  const overflow = el.ownerDocument.defaultView?.getComputedStyle(el).overflowY ?? '';
  return (overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight;
};

/** Is the wheel over something inside the frame that can still scroll that way? */
function canScrollWithin(target: EventTarget | null, deltaY: number): boolean {
  // The target comes from the frame's own window, so `instanceof Element` (this window's) won't do.
  const start =
    (target as Node | null)?.nodeType === Node.ELEMENT_NODE ? (target as Element) : null;
  for (let el = start; el; el = el.parentElement) {
    if (!scrolls(el)) continue;
    const atEnd =
      deltaY > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 0;
    if (!atEnd) return true;
  }
  return false;
}

/** The nearest scrolling container around the frame, or the page. */
function scrollerOf(frame: HTMLElement): Element {
  for (let el = frame.parentElement; el; el = el.parentElement) if (scrolls(el)) return el;
  return document.scrollingElement ?? document.documentElement;
}

/**
 * Draws its children as they look on a phone (D-141): inside an iframe as wide as the phone, so the
 * styles that depend on the window's width (font sizes in vw, the md: breakpoint) see a phone. The
 * children stay in this React tree (a portal), so their state and events work as usual; the page's
 * stylesheets and `<html>` attributes are copied into the frame.
 */
export function PhoneFrame({
  title,
  scale = 1,
  children,
}: {
  title: string;
  /** Drawn smaller (or larger), as a whole: the phone layout inside doesn't change. */
  scale?: number;
  children: ReactNode;
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const attach = useCallback((frame: HTMLIFrameElement | null) => {
    const doc = frame?.contentDocument;
    if (!doc?.body) return;
    if (!doc.body.dataset['phoneFrame']) {
      for (const attr of Array.from(document.documentElement.attributes)) {
        if (attr.name !== 'class') doc.documentElement.setAttribute(attr.name, attr.value);
      }
      for (const node of Array.from(
        document.head.querySelectorAll('style, link[rel="stylesheet"]'),
      )) {
        doc.head.appendChild(node.cloneNode(true));
      }
      doc.body.dataset['phoneFrame'] = 'true';
      Object.assign(doc.body.style, {
        margin: '0',
        padding: '0',
        background: 'transparent',
        overflow: 'hidden',
      });
      doc.documentElement.style.background = 'transparent';
      // The mouse wheel over the card scrolls the page around the frame (the preview column),
      // unless it is over a part of the card that scrolls on its own (long hints).
      doc.addEventListener(
        'wheel',
        (e) => {
          if (canScrollWithin(e.target, e.deltaY) || !frame) return;
          e.preventDefault();
          scrollerOf(frame).scrollBy({ top: e.deltaY, left: e.deltaX });
        },
        { passive: false },
      );
    }
    setBody(doc.body);
  }, []);
  return (
    <div
      className="relative shrink-0 overflow-hidden"
      style={{ width: PHONE_CARD_WIDTH * scale, height: PHONE_CARD_HEIGHT * scale }}
    >
      <iframe
        ref={attach}
        // Some browsers replace the first blank document when it loads: attach to the new one.
        onLoad={(e) => attach(e.currentTarget)}
        title={title}
        width={PHONE_CARD_WIDTH}
        height={PHONE_CARD_HEIGHT}
        className="absolute top-0 left-0 block origin-top-left border-0 bg-transparent"
        style={{ transform: scale === 1 ? undefined : `scale(${scale})` }}
      >
        {body && createPortal(children, body)}
      </iframe>
    </div>
  );
}
