import type { UsageMeterView } from '@myvocab/contracts';
import { PLAN_LIMIT_SOURCES, PLAN_LIMITS_CHECKED } from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { BackLink, backState, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { CHART_CARD, DailyBars, shortDay } from './DailyBars';
import { InfoTip } from './InfoTip';
import { ErrorState, Loading, PageTitle } from './ui';

type Status = UsageMeterView['status'];
const u = s.usage;

/** Status colours: the app's green / amber / red (always with the word beside them). */
const TONE: Record<Status, string> = {
  ok: 'text-know',
  warn: 'text-hint',
  danger: 'text-dontknow',
};
const FILL: Record<Status, string> = { ok: 'bg-know', warn: 'bg-hint', danger: 'bg-dontknow' };

/** "41,200", "0.9M", "25B". */
/** How often the open Usage page refreshes itself (the server's cache of today's numbers). */
export const USAGE_REFRESH_MS = 5 * 60_000;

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

/** "2026-12-06" as "06/12/2026", as dates read elsewhere in the admin. */
function shortDate(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** `/admin/usage` (FR-A80–A84): every meter, its limit, forecasts and the last 30 days. */
export function UsagePage() {
  const back = useBackFrom();
  const usage = useQuery({
    queryKey: ['admin', 'usage'],
    queryFn: adminApi.usage,
    // While the page is open and its tab is visible (hidden tabs pause): the server keeps today's
    // numbers 5 minutes, so a faster refresh would get the same ones back.
    refetchInterval: USAGE_REFRESH_MS,
  });
  if (usage.isError) return <ErrorState error={usage.error} onRetry={() => void usage.refetch()} />;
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
      {!d.connected && <p className="text-sm text-hint">{u.notConnected}</p>}
      {d.liveError && <p className="text-sm text-hint">{u.liveError}</p>}
      {d.extraCost !== null && d.extraCost > 0 && (
        <p className="text-sm font-medium">{u.extraCost(formatMoney(d.extraCost))}</p>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {d.meters.map((m) => (
          <MeterCard key={m.id} meter={m} />
        ))}
      </ul>
      {/* Where the limits come from (Cloudflare has no API for them) and when they were checked. */}
      <p className="text-sm text-muted">
        {u.limitsSource(shortDate(PLAN_LIMITS_CHECKED))}{' '}
        {(['workers', 'd1'] as const).map((k, i) => (
          <span key={k}>
            {i > 0 && ' · '}
            <a
              href={PLAN_LIMIT_SOURCES[k]}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline underline-offset-2"
            >
              {u.limitsLink[k]} <span aria-hidden="true">↗</span>
            </a>
          </span>
        ))}
      </p>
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
  if (m.id === 'errors') {
    const n = (v: number | null | undefined) => formatCount(v ?? 0);
    notes.push(u.errorsDetail(n(m.detail.typical), n(m.detail.server), n(m.detail.cloudflare)));
  }

  return (
    <li className={CHART_CARD} data-testid={`meter-${m.id}`}>
      <div className="flex flex-col gap-2">
        {/* The status stays top right on every card; a long title wraps beside it, with the period
          and the ⓘ kept together at its end. */}
        <div className="flex items-baseline justify-between gap-x-3">
          <h2 className="min-w-0 flex-1 font-semibold">
            {u.names[m.id]}
            {when && <span className="font-normal text-muted">{' ·'}</span>}{' '}
            <span className="whitespace-nowrap">
              {when && <span className="font-normal text-muted">{when} </span>}
              <InfoTip label={u.names[m.id]} text={u.info[m.id]} />
            </span>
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
      </div>
      <DailyBars
        label={u.chart(u.names[m.id])}
        history={m.history}
        format={(v) => value(m, v)}
        limit={m.period === 'day' ? m.limit : null}
        footer={
          m.id === 'rowsRead' ? (
            // What reads the rows (D-220): the Performance page's costliest statements.
            <Link
              to="/admin/performance"
              state={backState(s.nav.usage, '/admin/usage')}
              className="w-fit text-sm text-accent"
            >
              {u.rowsInPerformance}
            </Link>
          ) : m.id === 'dbSize' ? (
            // What takes the space, by type (D-294).
            <Link
              to="/admin/storage"
              state={backState(s.nav.usage, '/admin/usage')}
              className="w-fit text-sm text-accent"
            >
              {u.sizeInStorage}
            </Link>
          ) : m.id === 'errors' ? (
            // The errors behind the numbers (D-216): the Logs page's last 3 days of problems.
            <Link
              to="/admin/logs?range=3d"
              state={backState(s.nav.usage, '/admin/usage')}
              className="w-fit text-sm text-accent"
            >
              {u.errorsInLogs}
            </Link>
          ) : undefined
        }
      />
    </li>
  );
}
