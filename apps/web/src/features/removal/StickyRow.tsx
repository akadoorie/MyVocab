import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';

export type StickyRowHandle = {
  isStuck: () => boolean;
  /** Scrolls back to where what follows the row starts right under it. */
  toStart: () => void;
};

/**
 * The row of a list's main control and Undo (D-235, D-241): it scrolls with the page up to the top of the screen and
 * stays there, with the list passing under it. It gets its background and line only once stuck.
 */
export function StickyRow({
  ref,
  className = '',
  children,
}: {
  ref?: Ref<StickyRowHandle>;
  /** E.g. `sticky-row--admin`, which sticks under the admin's top bar. */
  className?: string;
  children: ReactNode;
}) {
  // Marks the row's own place in the page: once it is above where the row sticks, the row is stuck.
  const place = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  /** Where the row sticks: 0, or under a bar that stays at the top. */
  const topOf = () => (row.current ? parseFloat(getComputedStyle(row.current).top) || 0 : 0);
  const [stuck, setStuck] = useState(false);

  useImperativeHandle(ref, () => ({
    isStuck: () => (place.current?.getBoundingClientRect().top ?? 0) < topOf(),
    toStart: () => place.current?.scrollIntoView?.({ block: 'start' }),
  }));

  useEffect(() => {
    const el = place.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const top = topOf();
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setStuck(!entry.isIntersecting && entry.boundingClientRect.top < top);
      },
      { rootMargin: `${-top}px 0px 0px 0px` },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={place} aria-hidden="true" className="mt-2 -mb-px h-px" />
      <div
        ref={row}
        className={`sticky-row ${className} ${stuck ? 'is-stuck' : ''}`}
        data-testid="sticky-row"
      >
        {children}
      </div>
    </>
  );
}
