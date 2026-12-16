import { useEffect, useId, useRef, type ReactNode } from 'react';
import { adminStrings as s } from '../../../strings-admin';

/**
 * A term's or a hint's actions on the Resolve page (D-288): a sheet from the bottom on a phone, a
 * small panel in the middle on wide screens. Escape, Cancel or a tap outside closes it; focus moves
 * into it and comes back after.
 */
export function ActionSheet({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Once, where it opens: the focus isn't moved again while it is open.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('button, a')?.focus();
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
    };
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('keydown', escape);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 md:items-center"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-surface pt-2.5 pb-4 shadow-[0_-10px_40px_rgba(0,0,0,0.6)] md:max-w-sm md:rounded-xl"
      >
        <div aria-hidden="true" className="mx-auto mb-2.5 h-1 w-10 rounded bg-border md:hidden" />
        <h2 id={titleId} className="px-4.5 pb-1 text-base font-semibold">
          {title}
        </h2>
        {subtitle && <p className="px-4.5 pb-2 text-sm text-muted">{subtitle}</p>}
        <div className="border-t border-border">{children}</div>
        <div className="px-4.5 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 w-full rounded-[4px] bg-surface-2 hover:text-accent"
          >
            {s.common.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** One action in a sheet: a full-width row. */
export function SheetButton({
  onClick,
  danger = false,
  indent = false,
  expanded,
  children,
}: {
  onClick: () => void;
  danger?: boolean;
  /** A choice under an opened row (a meaning to move to). */
  indent?: boolean;
  /** For a row that opens the choices under it. */
  expanded?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={expanded}
      className={`flex min-h-12 w-full items-center gap-3 border-b border-border/50 text-start hover:bg-surface-2 ${indent ? 'ps-11 pe-4.5' : 'px-4.5'} ${danger ? 'text-dontknow' : ''} ${expanded ? 'bg-surface-2' : ''}`}
    >
      {children}
    </button>
  );
}
