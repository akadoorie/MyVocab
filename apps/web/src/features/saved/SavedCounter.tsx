import { strings } from '../../strings';

const R = 8;
const AROUND = 2 * Math.PI * R;
/** From this share of the limit it turns yellow. */
const NEAR = 0.9;

/**
 * How many cards are saved out of the learner's limit (D-247), at the end of the sticky row, where
 * Undo takes its place for a while. The ring fills up with them.
 */
export function SavedCounter({ used, limit }: { used: number; limit: number }) {
  const full = used >= limit;
  const near = full || used >= limit * NEAR;
  return (
    <div
      data-testid="saved-counter"
      data-state={full ? 'full' : near ? 'near' : 'room'}
      className={`ms-auto flex min-w-0 items-center gap-2 text-sm leading-tight ${near ? 'text-hint' : 'text-muted'}`}
    >
      <svg
        viewBox="0 0 20 20"
        aria-hidden="true"
        className={`h-6 w-6 shrink-0 -rotate-90 max-[359px]:hidden ${near ? '' : 'text-accent'}`}
        fill="none"
        strokeWidth={3}
      >
        <circle cx={10} cy={10} r={R} className="stroke-border" />
        <circle
          cx={10}
          cy={10}
          r={R}
          stroke="currentColor"
          strokeDasharray={AROUND}
          strokeDashoffset={full ? 0 : AROUND * (1 - used / limit)}
        />
      </svg>
      <span>
        <bdi dir="ltr" className="whitespace-nowrap">
          <strong className={`font-semibold ${near ? '' : 'text-text'}`}>{used}</strong> / {limit}
        </bdi>{' '}
        {full ? strings.saved.counterFull : strings.saved.counterSaved}
      </span>
    </div>
  );
}
