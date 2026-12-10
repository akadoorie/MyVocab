import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';

export type StickyRowHandle = {
  isStuck: () => boolean;
  /** Scrolls back to where what follows the row starts right under it. */
  toStart: () => void;
};

/**
 * The List / Cards switch's row (D-235): it scrolls with the page up to the top of the screen and
 * stays there, with the cards passing under it. It gets its background and line only once stuck.
 */
export function StickyRow({ ref, children }: { ref?: Ref<StickyRowHandle>; children: ReactNode }) {
  // Marks the row's own place in the page: once it is above the screen, the row is stuck.
  const place = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  useImperativeHandle(ref, () => ({
    isStuck: () => (place.current?.getBoundingClientRect().top ?? 0) < 0,
    toStart: () => place.current?.scrollIntoView?.({ block: 'start' }),
  }));

  useEffect(() => {
    const el = place.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={place} aria-hidden="true" className="mt-2 -mb-px h-px" />
      <div className={`saved-bar ${stuck ? 'is-stuck' : ''}`} data-testid="saved-bar">
        {children}
      </div>
    </>
  );
}
