import { useEffect, useId, useRef, useState } from 'react';
import { adminStrings as s } from '../../strings-admin';

/**
 * "What is this?" (D-195): a small ⓘ beside a heading or a number; hovering, focusing or tapping it
 * shows one or two sentences on what it means. Escape or a tap elsewhere closes it. Never inside a
 * link (a button can't be in one): beside it.
 */
export function InfoTip({
  label,
  text,
  align = 'start',
  className = '',
}: {
  /** What it explains, for the button's name: "What is this? Terms". */
  label: string;
  text: string;
  /** Which edge the tip lines up with (`end` near the right edge of the screen). */
  align?: 'start' | 'end';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  // The outer span takes the caller's placement (e.g. absolute in a corner); the inner one anchors
  // the tip to the button.
  return (
    <span className={className || undefined}>
      <span
        ref={box}
        className="relative inline-flex align-middle"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        <button
          type="button"
          aria-label={s.info.whatIs(label)}
          aria-expanded={open}
          aria-describedby={open ? id : undefined}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          className="-m-0.5 grid h-6 w-6 cursor-help place-items-center rounded-full text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <svg
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5.5M12 7.6v.2" />
          </svg>
        </button>
        {open && (
          <span
            role="tooltip"
            id={id}
            className={`absolute top-full z-40 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-[10px] border border-border bg-surface-2 p-3 text-start text-xs leading-relaxed font-normal tracking-normal text-text normal-case shadow-lg shadow-black/40 ${align === 'end' ? 'end-0' : 'start-0'}`}
          >
            {text}
          </span>
        )}
      </span>
    </span>
  );
}
