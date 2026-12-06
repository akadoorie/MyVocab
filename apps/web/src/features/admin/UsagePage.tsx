import type { UsageMeterView } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { ErrorState, Loading, PageTitle } from './ui';

type Status = UsageMeterView['status'];
const u = s.usage;

/** Status colours: the app's green / amber / red (always with the word beside them). */
const TONE: Record<Status, string> = {
  ok: 'text-know',
  warn: 'text-again',
  danger: 'text-dontknow',
};
const FILL: Record<Status, string> = { ok: 'bg-know', warn: 'bg-again', danger: 'bg-dontknow' };

/** "41,200", "0.9M", "25B". */
export function formatCount(n: number): string {
  if (n >= 1e9) return `${trim(n / 1e9)}B`;
  if (n >= 1e6) return `${trim(n / 1e6)}M`;
  return Math.round(n).toLocaleString('en-US');
}

function trim(n: number): string {
  return n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
}

export function formatBytes(n: number): string {
  if (n >= 1e9) return `${trim(n / 1e9)} GB`;
  return `${trim(n / 1e6)} MB`;
}

export function formatMs(n: number | null | undefined): string {
  if (n === null || n === undefined) return '–';
  return `${n >= 10 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')} ms`;
}

function formatPercent(p: number): string {
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1).replace(/\.0$/, '')}%`;
}

function formatMoney(n: number): string {
  return `$${n.toFixed(2)}`;
}

/** "05/12" (day/month, as the admin dates elsewhere). */
function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

function value(m: UsageMeterView, v: number): string {
  if (m.id === 'dbSize') return formatBytes(v);
  if (m.id === 'dbTime') return formatMs(v);
  return formatCount(v);
}

/** One line for the Dashboard: "API requests 41% today", "Requests stopped for CPU: 2". */
export function meterSummary(m: UsageMeterView): string {
  const name = u.names[m.id];
  if (m.percent !== null) {
    const when = u.period[m.period];
    return `${name} ${formatPercent(m.percent)}${when ? ` ${when}` : ''}`;
  }
  return `${name}: ${value(m, m.value)}`;
}

export function StatusLabel({ status }: { status: Status }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-medium ${TONE[status]}`}>
      <span
        aria-hidden="true"
        className={`inline-block h-2.5 w-2.5 rounded-full ${FILL[status]}`}
      />
      {u.status[status]}
    </span>
  );
}

/** `/admin/usage` (FR-A80–A84): every meter, its limit, forecasts and the last 30 days. */
export function UsagePage() {
  const back = useBackFrom();
  const usage = useQuery({ queryKey: ['admin', 'usage'], queryFn: adminApi.usage });
  if (usage.isError) return <ErrorState onRetry={() => void usage.refetch()} />;
  if (!usage.data) return <Loading />;
  const d = usage.data;
  const updated = d.updatedAt
    ? new Date(d.updatedAt).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : null;
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <PageTitle>{u.title}</PageTitle>
        <p className="text-sm text-muted">
          <Link to="/admin/settings" className="hover:text-accent">
            {u.plan(s.settings.plans[d.plan])}
          </Link>
          {updated && <> · {u.updated(updated)}</>}
        </p>
      </div>
      {!d.connected && <p className="text-sm text-again">{u.notConnected}</p>}
      {d.liveError && <p className="text-sm text-again">{u.liveError}</p>}
      {d.extraCost !== null && d.extraCost > 0 && (
        <p className="text-sm font-medium">{u.extraCost(formatMoney(d.extraCost))}</p>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {d.meters.map((m) => (
          <MeterCard key={m.id} meter={m} />
        ))}
      </ul>
    </div>
  );
}

function MeterCard({ meter: m }: { meter: UsageMeterView }) {
  const when = u.period[m.period];
  const notes: string[] = [];
  if (m.pacePercent !== null && (m.period === 'day' || m.period === 'month')) {
    notes.push(u.pace[m.period](formatPercent(m.pacePercent)));
  }
  if (m.daysTo80 !== null) {
    notes.push(m.daysTo80 > 365 ? u.to80OverAYear : u.to80(u.days(m.daysTo80)));
  }
  if (m.peak) notes.push(u.peak(formatPercent(m.peak.percent), shortDay(m.peak.day)));
  if (m.extraCost !== null && m.extraCost > 0) notes.push(u.cost(formatMoney(m.extraCost)));
  if (m.id === 'cpu') {
    notes.push(
      u.cpuDetail(formatMs(m.detail.p50Ms), formatMs(m.detail.p99Ms), formatMs(m.detail.limitMs)),
    );
  }
  if (m.id === 'dbTime') notes.push(u.dbTimeDetail(formatMs(m.detail.typicalMs)));

  return (
    <li
      className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4"
      data-testid={`meter-${m.id}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-semibold">
          {u.names[m.id]}
          {when && <span className="font-normal text-muted"> · {when}</span>}
        </h2>
        <StatusLabel status={m.status} />
      </div>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold">{value(m, m.value)}</span>
        {m.limit !== null && (
          <span className="text-sm text-muted">
            / {value(m, m.limit)}
            {u.per[m.period] && ` ${u.per[m.period]}`}
          </span>
        )}
        {m.percent !== null && (
          <span className="text-sm text-muted">· {formatPercent(m.percent)}</span>
        )}
      </p>
      {m.percent !== null && (
        <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div
            className={`h-full rounded-full ${FILL[m.status]}`}
            style={{ width: `${Math.min(100, Math.max(m.percent, m.percent > 0 ? 1 : 0))}%` }}
          />
        </div>
      )}
      {notes.length > 0 && <p className="text-sm text-muted">{notes.join(' · ')}</p>}
      <History meter={m} />
    </li>
  );
}

const CHART_H = 56;
const BAR_W = 8;
const GAP = 2;

/**
 * The last 30 days as thin bars (one series: no legend; the heading names it). The limit line is
 * drawn only when it's within reach of the bars, otherwise the bars would be flat lines. Hover or
 * focus a bar for its day and value.
 */
function History({ meter: m }: { meter: UsageMeterView }) {
  const [active, setActive] = useState<number | null>(null);
  const values = m.history.map((h) => h.value ?? 0);
  const max = Math.max(...values, 0);
  const daily = m.period === 'day' && m.limit !== null;
  const showLimit = daily && m.limit! <= max * 1.25;
  const top = Math.max(max, showLimit ? m.limit! : 0) || 1;
  const width = m.history.length * (BAR_W + GAP) - GAP;
  const y = (v: number) => CHART_H - (v / top) * CHART_H;
  const shown = active === null ? null : m.history[active];
  return (
    <figure className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${width} ${CHART_H}`}
        preserveAspectRatio="none"
        className="h-14 w-full"
        role="img"
        aria-label={u.chart(u.names[m.id])}
        onMouseLeave={() => setActive(null)}
      >
        <line x1={0} x2={width} y1={CHART_H - 0.5} y2={CHART_H - 0.5} className="stroke-border" />
        {m.history.map((h, i) => {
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
            y1={y(m.limit!)}
            y2={y(m.limit!)}
            className="stroke-dontknow"
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <figcaption className="flex justify-between text-xs text-muted" aria-live="polite">
        <span>
          {shown
            ? `${shortDay(shown.day)}: ${shown.value === null ? u.noData : value(m, shown.value)}`
            : shortDay(m.history[0]?.day ?? '')}
        </span>
        <span>{shortDay(m.history.at(-1)?.day ?? '')}</span>
      </figcaption>
    </figure>
  );
}
