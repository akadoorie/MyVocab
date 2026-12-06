import { useState } from 'react';
import { adminStrings as s } from '../../strings-admin';

const CHART_H = 56;
const BAR_W = 8;
const GAP = 2;

/** "05/12" (day/month, as the admin dates elsewhere). */
export function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/**
 * The last 30 days as thin bars (one series: no legend; the card's heading names it), for the Usage
 * and Learners pages. A `limit` line is drawn only when it's within reach of the bars, otherwise the
 * bars would be flat lines. Hover a bar for its day and value.
 */
export function DailyBars({
  label,
  history,
  format,
  limit = null,
}: {
  /** The chart's accessible name. */
  label: string;
  history: { day: string; value: number | null }[];
  format: (value: number) => string;
  limit?: number | null;
}) {
  const [active, setActive] = useState<number | null>(null);
  const values = history.map((h) => h.value ?? 0);
  const max = Math.max(...values, 0);
  const showLimit = limit !== null && limit <= max * 1.25;
  const top = Math.max(max, showLimit ? limit : 0) || 1;
  const width = history.length * (BAR_W + GAP) - GAP;
  const y = (v: number) => CHART_H - (v / top) * CHART_H;
  const shown = active === null ? null : history[active];
  return (
    <figure className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${width} ${CHART_H}`}
        preserveAspectRatio="none"
        className="h-14 w-full"
        role="img"
        aria-label={label}
        onMouseLeave={() => setActive(null)}
      >
        <line x1={0} x2={width} y1={CHART_H - 0.5} y2={CHART_H - 0.5} className="stroke-border" />
        {history.map((h, i) => {
          const v = h.value ?? 0;
          const height = Math.max(v > 0 ? 1.5 : 0, CHART_H - y(v));
          return (
            <g key={h.day}>
              {/* The hit area is the whole column, taller than the bar. */}
              <rect
                x={i * (BAR_W + GAP)}
                y={0}
                width={BAR_W + GAP}
                height={CHART_H}
                fill="transparent"
                onMouseEnter={() => setActive(i)}
              />
              <rect
                x={i * (BAR_W + GAP)}
                y={CHART_H - height}
                width={BAR_W}
                height={height}
                rx={2}
                className={i === active ? 'fill-accent' : 'fill-accent/60'}
                pointerEvents="none"
              />
            </g>
          );
        })}
        {showLimit && (
          <line
            x1={0}
            x2={width}
            y1={y(limit)}
            y2={y(limit)}
            className="stroke-dontknow"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <figcaption className="flex justify-between text-xs text-muted" aria-live="polite">
        <span>
          {shown
            ? `${shortDay(shown.day)}: ${shown.value === null ? s.usage.noData : format(shown.value)}`
            : shortDay(history[0]?.day ?? '')}
        </span>
        <span>{shortDay(history.at(-1)?.day ?? '')}</span>
      </figcaption>
    </figure>
  );
}
