import { LOG_RANGES, rayIdSchema, type LogEntry, type LogRange } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useSearchParams } from 'react-router';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { deployedText } from './Dashboard';
import { adminApi } from './admin-api';
import { ErrorState, Field, ghostButton, inputClass, Loading, PageTitle } from './ui';
import { Clearable } from '../../components/ClearableField';

const l = s.logs;

/**
 * `/admin/logs` (PRD §7.13, D-216): Cloudflare's Worker logs for the last hour to 3 days, problems
 * only by default, or one request's lines by its cf-ray. The choices live in the address, so a link
 * (the Usage page's) can open a view and Back returns to it.
 */
export function LogsPage() {
  const back = useBackFrom();
  const ids = { range: useId(), show: useId(), ray: useId() };
  const [params, setParams] = useSearchParams();
  const range: LogRange = (LOG_RANGES as readonly string[]).includes(params.get('range') ?? '')
    ? (params.get('range') as LogRange)
    : '24h';
  const problems = params.get('problems') !== 'false';
  const ray = params.get('ray') ?? '';
  // The box follows the address when a row's cf-ray (or Clear) changes it.
  const [rayInput, setRayInput] = useState(ray);
  const [shownRay, setShownRay] = useState(ray);
  if (shownRay !== ray) {
    setShownRay(ray);
    setRayInput(ray);
  }
  const rayValid = ray === '' || rayIdSchema.safeParse(ray).success;

  const set = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(changes)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true, state: back ? { back } : null },
    );

  const q = ray ? { ray } : { range, ...(problems ? {} : { problems: 'false' as const }) };
  const logs = useQuery({
    queryKey: ['admin', 'logs', q],
    queryFn: () => adminApi.logs(q),
    enabled: rayValid,
  });

  const withDetail = logs.data?.entries.some((e) => e.message !== null) ?? false;

  const submitRay = () => {
    const value = rayInput.trim();
    set({ ray: value === '' ? null : value });
  };

  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{l.title}</PageTitle>
        {/* Read on demand (D-216): the list never changes by itself while it's being read. */}
        <div className="flex items-center gap-3">
          {logs.dataUpdatedAt > 0 && (
            <span className="text-sm text-muted tabular-nums" data-testid="logs-updated">
              {l.updated(timeText(logs.dataUpdatedAt))}
            </span>
          )}
          <button
            type="button"
            className={ghostButton}
            disabled={!rayValid || logs.isFetching}
            onClick={() => void logs.refetch()}
          >
            {logs.isFetching && !logs.isPending ? s.common.loading : l.refresh}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-border bg-surface p-4 lg:grid-cols-[auto_auto_1fr]">
        <Field id={ids.range} label={l.range}>
          <select
            id={ids.range}
            value={range}
            disabled={ray !== ''}
            onChange={(e) => set({ range: e.target.value })}
            className={inputClass}
          >
            {LOG_RANGES.map((r) => (
              <option key={r} value={r}>
                {l.ranges[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field id={ids.show} label={l.show}>
          <select
            id={ids.show}
            value={problems ? 'problems' : 'all'}
            disabled={ray !== ''}
            onChange={(e) => set({ problems: e.target.value === 'all' ? 'false' : null })}
            className={inputClass}
          >
            <option value="problems">{l.problems}</option>
            <option value="all">{l.all}</option>
          </select>
        </Field>
        <Field id={ids.ray} label={l.ray} className="col-span-2 lg:col-span-1">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submitRay();
            }}
          >
            <Clearable label={l.ray} className="min-w-0 flex-1">
              <input
                id={ids.ray}
                autoComplete="off"
                spellCheck={false}
                value={rayInput}
                maxLength={40}
                placeholder={l.rayHint}
                onChange={(e) => setRayInput(e.target.value)}
                onBlur={submitRay}
                className={`${inputClass} font-mono`}
              />
            </Clearable>
            {ray !== '' && (
              <button type="button" className={ghostButton} onClick={() => set({ ray: null })}>
                {l.clearRay}
              </button>
            )}
          </form>
        </Field>
      </div>
      {!rayValid ? (
        <p role="alert" className="text-sm text-dontknow">
          {l.rayInvalid}
        </p>
      ) : logs.isPending ? (
        <Loading />
      ) : logs.isError ? (
        <ErrorState onRetry={() => void logs.refetch()} />
      ) : !logs.data.configured ? (
        <p className="text-sm text-hint">{l.notConfigured}</p>
      ) : logs.data.entries.length === 0 ? (
        <p className="py-8 text-center text-muted">{ray ? l.emptyRay : l.empty}</p>
      ) : (
        <>
          {logs.data.truncated && (
            <p className="text-sm text-muted">{l.truncated(logs.data.entries.length)}</p>
          )}
          <div className="max-h-[70dvh] overflow-auto rounded-[14px] border border-border bg-surface">
            <table className="w-full text-left text-sm" aria-label={l.title}>
              <thead className="sticky top-0 z-10 bg-surface-2 whitespace-nowrap text-muted">
                <tr>
                  <th className="py-2 ps-3 pe-2 font-medium">{l.time}</th>
                  <th className="px-2 py-2 font-medium">{l.request}</th>
                  <th className="px-2 py-2 font-medium">{l.status}</th>
                  <th className="px-2 py-2 font-medium last:pe-3">{l.ray}</th>
                  {/* No empty column: Detail only when a line has one. */}
                  {withDetail && <th className="py-2 ps-2 pe-3 font-medium">{l.detail}</th>}
                </tr>
              </thead>
              <tbody>
                {logs.data.entries.map((e, i) => (
                  <LogRow
                    key={`${e.at}-${i}`}
                    entry={e}
                    detail={withDetail}
                    current={ray}
                    onRay={(r) => set({ ray: r })}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** "17:35:02": when the list was read. */
export function timeText(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { hour12: false });
}

/** Red for a server error, a logged error or a stopped request. */
export function isProblem(e: LogEntry): boolean {
  return (
    (e.status !== null && e.status >= 500) ||
    e.level === 'error' ||
    (e.outcome !== null && e.outcome !== 'ok')
  );
}

/**
 * The app's own JSON line, readable: its `msg` first, then the other fields as "name: value"
 * (`level` is left out: the row's colour says it). Anything else is shown as it is.
 */
export function detailText(message: string | null): string | null {
  if (message === null) return null;
  try {
    const parsed: unknown = JSON.parse(message);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return message;
    const { msg, level: _level, ...rest } = parsed as Record<string, unknown>;
    const fields = Object.entries(rest).map(
      ([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`,
    );
    return [typeof msg === 'string' ? msg : null, ...fields].filter(Boolean).join(' · ');
  } catch {
    return message;
  }
}

const rayKey = (ray: string) => ray.split('-')[0]!.toLowerCase();

function LogRow({
  entry: e,
  detail,
  current,
  onRay,
}: {
  entry: LogEntry;
  detail: boolean;
  current: string;
  onRay: (ray: string) => void;
}) {
  const cell = 'px-2 py-2 align-top first:ps-3 last:pe-3';
  const problem = isProblem(e);
  const request =
    e.trigger === 'cron' || e.trigger === 'scheduled'
      ? l.cron
      : [e.method, e.path].filter(Boolean).join(' ');
  // The status, or why it stopped when that isn't a normal end.
  const status = [e.status, e.outcome && e.outcome !== 'ok' ? e.outcome : null]
    .filter((v) => v !== null)
    .join(' · ');
  return (
    <tr className="border-t border-border">
      {/* With seconds: lines of one request are seconds apart. */}
      <td className={`${cell} whitespace-nowrap text-muted tabular-nums`}>
        {deployedText(new Date(e.at).toISOString())}
        <span className="text-xs">:{String(new Date(e.at).getSeconds()).padStart(2, '0')}</span>
      </td>
      <td className={`${cell} font-mono whitespace-nowrap`}>{request}</td>
      <td className={`${cell} whitespace-nowrap ${problem ? 'text-dontknow' : 'text-muted'}`}>
        {status}
      </td>
      <td className={`${cell} font-mono text-xs whitespace-nowrap`}>
        {e.ray &&
          (current && rayKey(current) === rayKey(e.ray) ? (
            <span className="text-muted">{e.ray}</span>
          ) : (
            <button
              type="button"
              title={l.filterRay}
              onClick={() => onRay(e.ray!)}
              className="cursor-pointer text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {e.ray}
            </button>
          ))}
      </td>
      {detail && (
        <td
          className={`${cell} min-w-64 text-xs break-words ${problem ? 'text-dontknow' : 'text-muted'}`}
        >
          {detailText(e.message)}
        </td>
      )}
    </tr>
  );
}
