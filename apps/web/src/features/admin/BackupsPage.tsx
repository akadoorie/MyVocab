import {
  BACKUP_KEPT_DAYS,
  type AdminBackups,
  type BackupKindView,
  type BackupRunView,
} from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { deployedText } from './Dashboard';
import { ErrorState, Loading, PageTitle } from './ui';
import { InfoTip } from './InfoTip';
import { formatBytes, formatCount, StatusLabel } from './UsagePage';

const b = s.backups;
type Status = AdminBackups['status'];

/** "07/12/2026 03:17" in the admin's own time zone (as elsewhere in admin). */
const when = (ms: number) => deployedText(new Date(ms).toISOString());

/** Red when a daily backup is overdue or failed last; the restore test only yellow. */
function kindStatus(v: BackupKindView, overdue: Status): Status {
  return v.stale || v.last?.status === 'failed' ? overdue : 'ok';
}

/** Links to the run (and the commit, unless `runOnly`: the narrow history lists). */
function runLinks(run: BackupRunView, runOnly = false) {
  if (!run.repo) return null;
  const base = `https://github.com/${run.repo}`;
  return (
    <span className={`flex gap-2 ${runOnly ? 'justify-end' : ''}`}>
      {run.commit && !runOnly && (
        <a
          href={`${base}/commit/${run.commit}`}
          target="_blank"
          rel="noreferrer"
          className="text-accent hover:underline"
        >
          {b.commit} <span className="font-mono text-xs">{run.commit.slice(0, 7)}</span>
        </a>
      )}
      {run.runId && (
        <a
          href={`${base}/actions/runs/${run.runId}`}
          target="_blank"
          rel="noreferrer"
          className="text-accent hover:underline"
        >
          {b.run}
        </a>
      )}
    </span>
  );
}

function Card({
  title,
  scope,
  info,
  status,
  children,
}: {
  title: string;
  scope: string;
  /** "What is this?" (D-195). */
  info: string;
  status: Status;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="flex items-center gap-1.5 font-semibold">
          {title}
          <InfoTip label={title} text={info} />
        </h2>
        <StatusLabel status={status} />
      </div>
      <p className="text-xs text-muted">{scope}</p>
      {children}
    </section>
  );
}

/** "Last: 07/12/2026 03:17" (or "failed"), with the last success when the last run failed. */
function LastLine({
  view,
  extra,
  overdue = 'danger',
}: {
  view: BackupKindView;
  extra?: string;
  /** The colour of "Never": the card's own (the restore test is only yellow). */
  overdue?: Status;
}) {
  const last = view.last;
  if (!last)
    return (
      <p className={`text-sm ${overdue === 'danger' ? 'text-dontknow' : 'text-hint'}`}>{b.never}</p>
    );
  const failed = last.status === 'failed';
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className={failed ? 'text-dontknow' : ''}>
        {b.last(when(last.at))}
        {failed && ` · ${b.failed}`}
      </span>
      {failed && view.lastSuccess !== null && (
        <span className="text-muted">· {b.lastSuccess(when(view.lastSuccess))}</span>
      )}
      {extra && <span className="text-muted">· {extra}</span>}
      {runLinks(last)}
    </p>
  );
}

function changesText(run: BackupRunView): string | null {
  const c = run.changes;
  if (!c) return null;
  return c.added + c.edited + c.deleted === 0
    ? b.noChange
    : b.changes(c.added, c.edited, c.deleted);
}

/** The newest runs a history list shows before "Show all". */
const HISTORY_SHOWN = 10;

/**
 * One backup's runs while its copies are kept (BACKUP_KEPT_DAYS): each successful row is a copy
 * that can still be restored; a failed one shows the gap.
 */
function History({
  title,
  runs,
  detail,
}: {
  title: string;
  runs: readonly BackupRunView[];
  /** What the row says about a successful run (content: what changed; learner data: size). */
  detail: (run: BackupRunView) => string;
}) {
  const [all, setAll] = useState(false);
  if (runs.length === 0) return null;
  const shown = all ? runs : runs.slice(0, HISTORY_SHOWN);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">{title}</h2>
      <div className="overflow-auto rounded-[14px] border border-border bg-surface">
        <table className="w-full text-left text-sm" aria-label={title}>
          <tbody>
            {shown.map((r) => (
              <tr
                key={`${r.at}-${r.runId ?? ''}`}
                className="border-t border-border first:border-t-0"
              >
                <td className="py-2 ps-3 pe-2 whitespace-nowrap text-muted tabular-nums">
                  {when(r.at)}
                </td>
                <td
                  className={`px-2 py-2 whitespace-nowrap ${r.status === 'failed' ? 'text-dontknow' : ''}`}
                >
                  {r.status === 'failed' ? b.failed : detail(r)}
                </td>
                <td className="py-2 ps-2 pe-3 whitespace-nowrap">{runLinks(r, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {runs.length > HISTORY_SHOWN && (
        <button
          type="button"
          className="self-start text-sm text-accent hover:underline"
          onClick={() => setAll((v) => !v)}
          aria-expanded={all}
        >
          {all ? b.showFewer : b.showAll(runs.length)}
        </button>
      )}
    </section>
  );
}

/** `/admin/backups` (PRD §7.12): what is backed up, when, how big, and whether anything is overdue. */
export function BackupsPage() {
  const back = useBackFrom();
  const q = useQuery({ queryKey: ['admin', 'backups'], queryFn: adminApi.backups });
  // Its own request: whole-table counts, so the menu's dot and the Dashboard don't read them.
  const live = useQuery({ queryKey: ['admin', 'backups', 'live'], queryFn: adminApi.backupsLive })
    .data?.live;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const content = d.content.last;
  const tables = Object.keys(b.tables).filter((t) => content?.tables?.[t] !== undefined);
  const tt = d.timeTravel;
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <PageTitle>{b.title}</PageTitle>
        <StatusLabel status={d.status} />
      </div>
      {!d.configured && <p className="text-sm text-hint">{b.notConfigured}</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        <Card
          title={b.content}
          info={b.info.content(BACKUP_KEPT_DAYS.content)}
          scope={b.contentScope(BACKUP_KEPT_DAYS.content)}
          status={kindStatus(d.content, 'danger')}
        >
          <LastLine
            view={d.content}
            extra={content ? (changesText(content) ?? undefined) : undefined}
          />
          {tables.length > 0 && (
            <p className="flex flex-wrap gap-x-3 text-sm" data-testid="content-tables">
              {tables.map((t) => {
                const saved = content!.tables![t]!;
                const now = live?.[t];
                return (
                  <span key={t}>
                    {b.tables[t]}{' '}
                    <span className="font-semibold tabular-nums">{formatCount(saved)}</span>
                    {now !== undefined && now !== saved && (
                      <span className="text-muted"> ({b.liveNow(formatCount(now))})</span>
                    )}
                  </span>
                );
              })}
            </p>
          )}
        </Card>
        <Card
          title={b.full}
          info={b.info.full(BACKUP_KEPT_DAYS.full)}
          scope={b.fullScope(BACKUP_KEPT_DAYS.full)}
          status={kindStatus(d.full, 'danger')}
        >
          <LastLine
            view={d.full}
            extra={
              d.full.last?.sizeBytes !== undefined ? formatBytes(d.full.last.sizeBytes) : undefined
            }
          />
        </Card>
        <Card
          title={b.restoreTest}
          info={b.info.restoreTest}
          scope={b.restoreTestScope}
          status={kindStatus(d.restoreTest, 'warn')}
        >
          <LastLine view={d.restoreTest} overdue="warn" />
        </Card>
        <Card
          title={b.timeTravel}
          info={b.info.timeTravel}
          scope={b.timeTravelScope(tt.retentionDays)}
          status={tt.status === 'ok' ? 'ok' : 'warn'}
        >
          <p className="text-sm">
            {b.oldest(when(tt.oldest))}
            {tt.status !== 'ok' && (
              <span className={tt.status === 'error' ? 'text-hint' : 'text-muted'}>
                {' '}
                · {tt.status === 'error' ? b.timeTravelError : b.timeTravelUnknown}
              </span>
            )}
          </p>
        </Card>
      </div>
      {/* Side by side on desktop, like the cards; each column keeps its own height. */}
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <History
          title={b.history(b.content, BACKUP_KEPT_DAYS.content)}
          runs={d.content.history}
          detail={(r) => changesText(r) ?? ''}
        />
        <History
          title={b.history(b.full, BACKUP_KEPT_DAYS.full)}
          runs={d.full.history}
          detail={(r) => (r.sizeBytes !== undefined ? formatBytes(r.sizeBytes) : '')}
        />
      </div>
    </div>
  );
}
