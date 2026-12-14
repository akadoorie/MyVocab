import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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

/** A stylesheet that hasn't loaded in this time is given up on, so the frame still shows. */
const STYLES_TIMEOUT_MS = 2000;

/** Resolves when a copied `<link rel=stylesheet>` has loaded (or failed, or taken too long). */
const loaded = (link: Element) =>
  new Promise<void>((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
    window.setTimeout(resolve, STYLES_TIMEOUT_MS);
  });

/**
 * The rules of a `<style>` or `<link rel=stylesheet>` of this page as text, or null when they can't
 * be read (not loaded yet, or from another site). A `media` attribute is kept as an `@media` block.
 */
export function sheetText(node: Element): string | null {
  const owner = node as HTMLLinkElement | HTMLStyleElement;
  try {
    const rules = owner.sheet?.cssRules;
    if (!rules) return null;
    const text = Array.from(rules, (rule) => rule.cssText).join('\n');
    return owner.media && owner.media !== 'all' ? `@media ${owner.media} {\n${text}\n}` : text;
  } catch {
    return null; // another site's rules can't be read
  }
}

/**
 * Copies this page's stylesheets into the frame's document. The ones already loaded here go in as
 * one stylesheet built from their text (allowed by the page's CSP, which refuses a `<style>`), so
 * the frame fetches nothing: a page left open across a deploy would ask for a file the deploy
 * removed, and get the app's page instead of the styles. The rest are fetched as before; returns
 * a promise for each, which settles when it has loaded (or failed, or taken too long).
 */
function copyStyles(doc: Document): Promise<void>[] {
  const nodes = Array.from(document.head.querySelectorAll('style, link[rel="stylesheet"]'));
  const texts = nodes.map(sheetText);
  const Sheet = doc.defaultView?.CSSStyleSheet;
  const built = Sheet && texts.every((text) => text !== null);
  if (built) {
    const sheet = new Sheet();
    sheet.replaceSync(texts.join('\n'));
    doc.adoptedStyleSheets = [sheet];
    return [];
  }
  // Some can't be read (or the browser can't build a stylesheet): fetch them all, in their order.
  const links: Promise<void>[] = [];
  for (const node of nodes) {
    const copy = doc.head.appendChild(node.cloneNode(true)) as Element;
    if (copy.tagName === 'LINK') links.push(loaded(copy));
  }
  return links;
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
 * stylesheets (see `copyStyles`) and `<html>` attributes are copied into the frame. The children are drawn once any fetched stylesheet has loaded, so they start
 * styled and their animations can play.
 */
export function PhoneFrame({
  title,
  scale = 1,
  onReady,
  children,
}: {
  title: string;
  /** Drawn smaller (or larger), as a whole: the phone layout inside doesn't change. */
  scale?: number;
  /** Called once the children are drawn, styled. */
  onReady?: () => void;
  children: ReactNode;
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  });
  useEffect(() => {
    if (body) onReadyRef.current?.();
  }, [body]);
  const attach = useCallback((frame: HTMLIFrameElement | null) => {
    const doc = frame?.contentDocument;
    // Prepared once per document; a second call for the same one waits for the same stylesheets.
    if (!doc?.body || doc.body.dataset['phoneFrame']) return;
    for (const attr of Array.from(document.documentElement.attributes)) {
      if (attr.name !== 'class') doc.documentElement.setAttribute(attr.name, attr.value);
    }
    const links = copyStyles(doc);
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
    // Draw only into the frame's current document (some browsers replace the first one).
    void Promise.all(links).then(() => {
      if (frame?.contentDocument === doc) setBody(doc.body);
    });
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
