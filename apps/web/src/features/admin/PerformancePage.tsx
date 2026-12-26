import { USAGE_DETAIL_RANGES, type UsageDetailRange } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { InfoTip } from './InfoTip';
import { ErrorState, inputClass, Loading, PageTitle } from './ui';
import { formatCount, formatMs } from './UsagePage';

const t = s.performance;

/**
 * System → Performance (PRD FR-A84b–c, D-218, D-220), under Usage in the menu: what uses the plan
 * and how fast it answers — which database statements read the most rows, which API calls are
 * made and how fast, and which burst limits refused requests. Today or the last 7 days.
 */
export function PerformancePage() {
  const rangeId = useId();
  const back = useBackFrom();
  const [range, setRange] = useState<UsageDetailRange>('today');
  const details = useQuery({
    queryKey: ['admin', 'usage', 'details', range],
    queryFn: () => adminApi.usageDetails({ range }),
  });
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{t.title}</PageTitle>
        <label className="flex items-center gap-2 text-sm text-muted" htmlFor={rangeId}>
          {t.range}
          <select
            id={rangeId}
            value={range}
            onChange={(e) => setRange(e.target.value as UsageDetailRange)}
            className={`${inputClass} w-auto`}
          >
            {USAGE_DETAIL_RANGES.map((r) => (
              <option key={r} value={r}>
                {t.ranges[r]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {details.isPending ? (
        <Loading />
      ) : details.isError ? (
        <ErrorState error={details.error} onRetry={() => void details.refetch()} />
      ) : !details.data.connected ? (
        <p className="text-sm text-hint">{t.notConnected}</p>
      ) : (
        <>
          {details.data.partial && <p className="text-sm text-hint">{t.partial}</p>}
          <Table
            title={t.queries}
            info={t.queriesInfo}
            empty={t.none}
            head={[t.statement, t.calls, t.rowsRead, t.share, t.rowsWritten, t.dbTime]}
            rows={details.data.queries.map((q) => [
              <code key="sql" className="line-clamp-2 text-xs break-all" title={q.sql}>
                {q.sql}
              </code>,
              formatCount(q.calls),
              formatCount(q.rowsRead),
              details.data.rowsReadTotal > 0
                ? `${Math.round((100 * q.rowsRead) / details.data.rowsReadTotal)}%`
                : '–',
              formatCount(q.rowsWritten),
              formatMs(q.durationMs),
            ])}
          />
          <Table
            title={t.routes}
            info={t.routesInfo}
            empty={t.noRoutes}
            head={[t.route, t.calls, t.typical, t.slowest]}
            rows={details.data.routes.map((r) => [
              <code key="route" className="text-xs whitespace-nowrap">
                {r.route}
              </code>,
              formatCount(r.calls),
              formatMs(r.p50Ms),
              formatMs(r.p95Ms),
            ])}
          />
          <Table
            title={t.burst}
            info={t.burstInfo}
            empty={t.none}
            head={[t.rule, t.guests, t.registered, t.other]}
            rows={details.data.burst.map((b) => [
              t.rules[b.rule],
              formatCount(b.guest),
              formatCount(b.registered),
              formatCount(b.other),
            ])}
          />
        </>
      )}
    </div>
  );
}

/** A titled table; the first column is text, the others numbers (right-aligned). */
function Table({
  title,
  info,
  empty,
  head,
  rows,
}: {
  title: string;
  info: string;
  empty: string;
  head: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4">
      <h3 className="flex items-center gap-1 font-semibold">
        {title}
        <InfoTip label={title} text={info} />
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label={title}>
            <thead className="text-muted">
              <tr>
                {head.map((h, i) => (
                  <th
                    key={h}
                    className={`py-1 font-medium whitespace-nowrap ${i === 0 ? 'pe-3 text-start' : 'ps-3 text-end'}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((cells, r) => (
                <tr key={r} className="border-t border-border align-top">
                  {cells.map((cell, i) => (
                    <td
                      key={i}
                      className={`py-1.5 ${i === 0 ? 'min-w-48 pe-3' : 'ps-3 text-end whitespace-nowrap tabular-nums'}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
