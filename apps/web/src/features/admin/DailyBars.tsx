import { useId, useState, type ReactNode } from 'react';
import { adminStrings as s } from '../../strings-admin';

const CHART_H = 80;
const BAR_W = 8;
const GAP = 2;

/** "05/12" (day/month, as the admin dates elsewhere). */
export function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/**
 * The top of the scale: the highest value rounded up to a tidy number, so the axis reads 0 / 200 /
 * 400 rather than 0 / 175 / 350. Whole-number series stay whole: up to 10 the top is the highest value
 * (made even so its middle is a whole number too); above that 1, 2, 4, 6, 8 or 10 × a power of ten.
 */
export function scaleTop(max: number, whole: boolean): number {
  if (max <= 0) return 1;
  if (whole && max <= 10) return max === 1 ? 1 : Math.ceil(max / 2) * 2;
  const pow = 10 ** Math.floor(Math.log10(max));
  // Halves of these (0.5, 1, 2, 3, 4, 5) stay round, so the middle label is never rounded off.
  return [1, 2, 4, 6, 8, 10].map((m) => m * pow).find((t) => t >= max)!;
}

/** The labelled lines: 0, the middle (when it's a whole number for a whole-number series) and the top. */
export function scaleTicks(top: number, whole: boolean): number[] {
  const mid = top / 2;
  return !whole || Number.isInteger(mid) ? [0, mid, top] : [0, top];
}

type Split = { guest: number; registered: number };
type Day = { day: string; value: number | null; split?: Split | null };

/**
 * A day's bar in its three parts (D-215): guests at the bottom, registered above, "other" on top.
 * The total is Cloudflare's; the counted parts never draw past it.
 */
export function splitParts(value: number, split: Split | null | undefined) {
  if (!split) return null;
  const guest = Math.min(split.guest, value);
  const registered = Math.min(split.registered, value - guest);
  return { guest, registered, other: value - guest - registered };
}

const PART_FILL = {
  guest: 'fill-chart-guest',
  registered: 'fill-chart-registered',
  other: 'fill-chart-other',
};
const PART_BG = {
  guest: 'bg-chart-guest',
  registered: 'bg-chart-registered',
  other: 'bg-chart-other',
};
const PARTS = ['guest', 'registered', 'other'] as const;

/**
 * A card holding a chart, in a grid of cards (D-222): three rows shared with the cards beside it
 * (subgrid), so side by side the charts' zero lines are on one line whatever is above or below
 * them. Its children: the text above the chart, then DailyBars (the chart, then what's under it).
 */
export const CHART_CARD =
  'row-span-3 grid grid-rows-subgrid gap-y-2 rounded-[14px] border border-border bg-surface p-4';

/**
 * The last 30 days as thin bars (one series: no legend; the card's heading names it), for the Usage
 * and Learners pages. A series with a guest / registered split (D-215) is drawn in three stacked
 * colours, with a legend under it; with a labelled scale on the start side so a bar's height reads at a glance. A
 * `limit` line is drawn only when it's within reach of the bars, otherwise the bars would be flat
 * lines. Hover a bar for its day and exact value.
 */
export function DailyBars({
  label,
  history,
  format,
  limit = null,
  footer,
}: {
  /** The chart's accessible name. */
  label: string;
  history: Day[];
  format: (value: number) => string;
  limit?: number | null;
  /** Under the chart, after the legend: a link. Its own row of the card (CHART_CARD). */
  footer?: ReactNode;
}) {
  const [active, setActive] = useState<number | null>(null);
  const clipId = useId();
  const stacked = history.some((h) => h.split);
  const values = history.map((h) => h.value ?? 0);
  const max = Math.max(...values, 0);
  const whole = values.every(Number.isInteger);
  const showLimit = limit !== null && limit <= max * 1.25;
  const top = Math.max(scaleTop(max, whole), showLimit ? limit : 0);
  const ticks = scaleTicks(top, whole && Number.isInteger(top));
  const width = history.length * (BAR_W + GAP) - GAP;
  const y = (v: number) => CHART_H - (v / top) * CHART_H;
  const shown = active === null ? null : history[active];
  return (
    <>
      {/* Top of its row of the card (CHART_CARD): charts side by side start on one line, so their
        zero lines match; pt-2 keeps the top label (half above the chart) off the text above. */}
      <figure className="grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-2 gap-y-1 pt-2">
        {/* The scale, outside the SVG so the stretched chart never distorts its text. */}
        <div aria-hidden="true" className="relative text-end text-[11px] text-muted tabular-nums">
          <span className="invisible block h-0 overflow-hidden">{format(top)}</span>
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute end-0 -translate-y-1/2 leading-none"
              style={{ top: `${(y(t) / CHART_H) * 100}%` }}
            >
              {format(t)}
            </span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${width} ${CHART_H}`}
          preserveAspectRatio="none"
          className="h-20 w-full overflow-visible"
          role="img"
          aria-label={label}
          onMouseLeave={() => setActive(null)}
        >
          {ticks.map((t) => (
            <line
              key={t}
              x1={0}
              x2={width}
              y1={t === 0 ? CHART_H - 0.5 : y(t)}
              y2={t === 0 ? CHART_H - 0.5 : y(t)}
              className={t === 0 ? 'stroke-border' : 'stroke-border/50'}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {history.map((h, i) => {
            const v = h.value ?? 0;
            const height = Math.max(v > 0 ? 1.5 : 0, CHART_H - y(v));
            const x = i * (BAR_W + GAP);
            if (stacked) {
              // Days before the split was counted are all "other".
              const parts = splitParts(v, h.split) ?? { guest: 0, registered: 0, other: v };
              let base = CHART_H;
              return (
                <g key={h.day} className={i === active ? 'brightness-125' : undefined}>
                  <clipPath id={`${clipId}-${i}`}>
                    <rect x={x} y={CHART_H - height} width={BAR_W} height={height} rx={2} />
                  </clipPath>
                  <rect
                    x={x}
                    y={0}
                    width={BAR_W + GAP}
                    height={CHART_H}
                    fill="transparent"
                    onMouseEnter={() => setActive(i)}
                  />
                  <g clipPath={`url(#${clipId}-${i})`} pointerEvents="none">
                    {PARTS.map((p) => {
                      const part = v > 0 ? (parts[p] / v) * height : 0;
                      base -= part;
                      return part > 0 ? (
                        <rect
                          key={p}
                          data-part={p}
                          x={x}
                          y={base}
                          width={BAR_W}
                          height={part}
                          className={PART_FILL[p]}
                        />
                      ) : null;
                    })}
                  </g>
                </g>
              );
            }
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
                  className={i === active ? 'fill-chart-hover' : 'fill-chart'}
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
        <span />
        <figcaption className="flex justify-between gap-2 text-xs text-muted" aria-live="polite">
          <span>
            {shown
              ? `${shortDay(shown.day)}: ${shown.value === null ? s.usage.noData : format(shown.value)}${stacked ? splitText(shown, format) : ''}`
              : shortDay(history[0]?.day ?? '')}
          </span>
          {!(shown && stacked) && <span>{shortDay(history.at(-1)?.day ?? '')}</span>}
        </figcaption>
      </figure>
      {(stacked || footer) && (
        <div className="flex flex-col gap-2">
          {stacked && (
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
              {PARTS.map((p) => (
                <li key={p} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`inline-block h-2 w-2 rounded-sm ${PART_BG[p]}`}
                  />
                  {s.usage.split[p]}
                </li>
              ))}
            </ul>
          )}
          {footer}
        </div>
      )}
    </>
  );
}

/** " · guests 700 · registered 480 · other 60", or " · not split" for a day before the labels. */
function splitText(d: Day, format: (value: number) => string): string {
  if (d.value === null) return '';
  const parts = splitParts(d.value, d.split);
  if (!parts) return ` · ${s.usage.notSplit}`;
  return PARTS.map((p) => ` · ${s.usage.split[p].toLowerCase()} ${format(parts[p])}`).join('');
}
