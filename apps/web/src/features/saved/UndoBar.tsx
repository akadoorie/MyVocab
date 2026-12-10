import { useEffect, useRef } from 'react';
import { UNDO_MS } from '../../lib/undo';
import { strings } from '../../strings';

const R = 8;
const AROUND = 2 * Math.PI * R;

/**
 * At the bottom of the screen while a removed card can come back (D-234): what was removed, Undo,
 * and a ring that runs out at `until`. Give it a `key` per removal.
 */
export function UndoBar({
  text,
  until,
  onUndo,
}: {
  text: string;
  until: number;
  onUndo: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  useEffect(() => {
    // The bookmark is gone with its card: the keyboard goes on from Undo.
    button.current?.focus({ preventScroll: true });
  }, []);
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
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom,0px))] z-50 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-[14px] border border-[rgba(139,108,255,0.35)] bg-surface-2 py-1 ps-3.5 pe-1.5 text-sm shadow-[0_8px_30px_rgba(0,0,0,0.5)]">
        <svg
          viewBox="0 0 20 20"
          aria-hidden="true"
          className="h-5 w-5 shrink-0 -rotate-90 text-accent motion-reduce:hidden"
          fill="none"
          strokeWidth={2.5}
        >
          <circle cx={10} cy={10} r={R} className="stroke-border" />
          <circle ref={ring} cx={10} cy={10} r={R} stroke="currentColor" strokeDasharray={AROUND} />
        </svg>
        <span role="status" className="min-w-0 truncate">
          {strings.saved.removed(text)}
        </span>
        <button
          ref={button}
          type="button"
          data-sound="none"
          aria-label={strings.saved.undoLabel(text)}
          onClick={onUndo}
          className="min-h-11 shrink-0 rounded-[10px] px-3 font-semibold text-accent hover:text-text"
        >
          {strings.saved.undo}
        </button>
      </div>
    </div>
  );
}
