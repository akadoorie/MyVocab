import { useEffect, useLayoutEffect, useRef } from 'react';
import { UNDO_MS } from '../../lib/undo';
import { strings } from '../../strings';
import { moveUndo } from './undo-motion';

const R = 8;
const AROUND = 2 * Math.PI * R;

/**
 * At the end of the sticky row while something removed can come back (D-234, D-235, D-241):
 * what was removed, Undo, and a ring that runs out at `until`. Give it a `key` per removal.
 */
export function UndoBar({
  text,
  status,
  label,
  until,
  from,
  takeFocus,
  still = false,
  undoText = strings.undo,
  onUndo,
}: {
  /** What was removed, and under it what happened to it. */
  text: string;
  status: string;
  /** The button's name, e.g. "Undo: keep …". */
  label: string;
  until: number;
  /** The one removed row (its `data-row`), which it comes from; none for several. */
  from: string | undefined;
  /** Not after a swipe (D-240): nothing had the focus, and a frame would show. */
  takeFocus: boolean;
  /** Doesn't come from the row or pump (quick terms, D-275); the ring still runs. */
  still?: boolean;
  /** The button's text, for a page that isn't in the learner's language (admin). */
  undoText?: string;
  onUndo: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  useEffect(() => {
    // The button that was pressed is gone with its row: the keyboard goes on from Undo.
    if (takeFocus) button.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  useLayoutEffect(() => {
    if (still || !bar.current || !button.current) return;
    const row = from ? document.querySelector<HTMLElement>(`[data-row="${from}"]`) : null;
    return moveUndo(bar.current, button.current, row, until);
  }, [from, until, still]);
  useEffect(() => {
    const left = Math.max(0, until - Date.now());
    const gone = AROUND * (1 - left / UNDO_MS);
    const run = ring.current?.animate?.(
      [{ strokeDashoffset: gone }, { strokeDashoffset: AROUND }],
      { duration: left, fill: 'forwards' },
    );
    return () => run?.cancel();
  }, [until]);
  return (
    <div
      ref={bar}
      data-testid="undo-bar"
      className="ms-auto flex h-[50px] min-w-0 items-center gap-2 rounded-[12px] border border-[rgba(139,108,255,0.35)] bg-surface-2 ps-2.5 pe-1 text-sm"
    >
      <svg
        viewBox="0 0 20 20"
        aria-hidden="true"
        className="h-5 w-5 shrink-0 -rotate-90 text-accent motion-reduce:hidden max-[379px]:hidden"
        fill="none"
        strokeWidth={2.5}
      >
        <circle cx={10} cy={10} r={R} className="stroke-border" />
        <circle ref={ring} cx={10} cy={10} r={R} stroke="currentColor" strokeDasharray={AROUND} />
      </svg>
      <div role="status" className="min-w-0 max-w-80 leading-tight">
        <bdi className="block truncate font-medium">{text}</bdi>{' '}
        <span className="block text-xs text-muted">{status}</span>
      </div>
      <button
        ref={button}
        type="button"
        data-sound="none"
        aria-label={label}
        onClick={onUndo}
        className="relative min-h-10 shrink-0 rounded-[10px] bg-accent-strong px-3 font-bold text-[var(--on-color)] after:absolute after:-inset-1 hover:brightness-110"
      >
        {undoText}
      </button>
    </div>
  );
}
