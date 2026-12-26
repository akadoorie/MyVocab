import type { AdminStorage, StorageGaugeView } from '@myvocab/contracts';
import {
  STORAGE_LIMIT_SOURCES,
  STORAGE_LIMITS_CHECKED,
  UNMEASURED_RETENTION,
  worstStatus,
} from '@myvocab/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { deployedText } from './Dashboard';
import { InfoTip } from './InfoTip';
import { ErrorState, ghostButton, Loading, PageTitle } from './ui';
import { formatCount, StatusLabel } from './UsagePage';

const t = s.storage;
type Group = AdminStorage['database']['groups'][number];
type Repo = AdminStorage['github']['repos'][number];

export const STORAGE_QUERY = ['admin', 'storage'] as const;

/** "850 B", "12 KB", "1.8 MB", "10 GB" (decimal, as Cloudflare and GitHub publish their limits). */
export function formatSize(n: number): string {
  const abs = Math.abs(n);
  const one = (v: number) => (v >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''));
  if (abs >= 1e9) return `${one(n / 1e9)} GB`;
  if (abs >= 1e6) return `${one(n / 1e6)} MB`;
  if (abs >= 1e3) return `${one(n / 1e3)} KB`;
  return `${Math.round(n)} B`;
}

function formatPercent(p: number): string {
  if (p > 0 && p < 0.1) return '<0.1%';
  return `${p >= 10 || p === 0 ? Math.round(p) : p.toFixed(1).replace(/\.0$/, '')}%`;
}

/** "+12 KB since 18/11" (− for less); null without an earlier measurement. */
function changeText(change: { bytes: number; since: string } | null): string | null {
  if (!change) return null;
  const [, m, d] = change.since.split('-');
  const amount =
    change.bytes === 0
      ? t.noChange
      : `${change.bytes > 0 ? '+' : '−'}${formatSize(Math.abs(change.bytes))}`;
  return change.bytes === 0 ? `${amount} · ${d}/${m}` : t.since(amount, `${d}/${m}`);
}

const when = (ms: number) => deployedText(new Date(ms).toISOString());

const FILL = { ok: 'bg-know', warn: 'bg-hint', danger: 'bg-dontknow' } as const;

/** A figure's bar against its limit, in the status colour (decorative: the numbers say it). */
function GaugeBar({ gauge, thin = false }: { gauge: StorageGaugeView; thin?: boolean }) {
  if (gauge.percent === null) return null;
  const width = Math.min(100, Math.max(gauge.percent, gauge.percent > 0 ? 1 : 0));
  return (
    <div
      className={`${thin ? 'h-1.5' : 'h-2'} overflow-hidden rounded-full bg-surface-2`}
      aria-hidden="true"
    >
      <div className={`h-full rounded-full ${FILL[gauge.status]}`} style={{ width: `${width}%` }} />
    </div>
  );
}

/** "1.8 MB / 500 MB · 0.4%". */
function GaugeFigures({
  gauge,
  recommended = false,
  big = false,
}: {
  gauge: StorageGaugeView;
  recommended?: boolean;
  big?: boolean;
}) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className={big ? 'text-2xl font-semibold' : 'font-medium'}>
        {formatSize(gauge.value)}
      </span>
      {gauge.limit !== null && (
        <span className="text-sm text-muted">
          {t.of(formatSize(gauge.limit))}
          {recommended && ` ${t.recommended}`}
        </span>
      )}
      {gauge.percent !== null && (
        <span className="text-sm text-muted">· {formatPercent(gauge.percent)}</span>
      )}
    </span>
  );
}

/** Each type's tint in the stacked bar: the admin's purple, darkest first; never a status colour. */
const TINT: Record<Group['id'], string> = {
  vocabulary: 'bg-accent',
  derived: 'bg-accent/70',
  learners: 'bg-accent/45',
  admin: 'bg-accent/30',
  housekeeping: 'bg-accent/18',
  other: 'bg-chart-other',
  // Empty space looks empty: the track's own colour, outlined in the legend.
  overhead: 'bg-surface-2',
};

function Swatch({ id }: { id: Group['id'] }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-3 w-3 shrink-0 rounded-[3px] ${TINT[id]} ${id === 'overhead' ? 'border border-border' : ''}`}
    />
  );
}

/** What fills the database, one segment per type (the table below gives the numbers). */
function Composition({ groups, total }: { groups: Group[]; total: number }) {
  if (total <= 0) return null;
  return (
    <div
      role="img"
      aria-label={`${t.composition}: ${groups
        .map((g) => `${t.groups[g.id]} ${formatPercent((g.bytes / total) * 100)}`)
        .join(', ')}`}
      className="flex h-4 overflow-hidden rounded-[6px] border border-border bg-surface-2"
      data-testid="storage-composition"
    >
      {groups.map((g) =>
        g.bytes > 0 ? (
          <div
            key={g.id}
            className={`h-full ${TINT[g.id]} border-e border-bg last:border-e-0`}
            style={{ width: `${(g.bytes / total) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  );
}

function Card({
  title,
  info,
  status,
  scope,
  children,
  testId,
}: {
  title: ReactNode;
  info: { label: string; text: string } | null;
  status: AdminStorage['status'] | null;
  scope: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  return (
    <section
      className="flex min-w-0 flex-col gap-3 rounded-[14px] border border-border bg-surface p-4"
      data-testid={testId}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="flex min-w-0 items-center gap-1.5 font-semibold">
          {title}
          {info && <InfoTip label={info.label} text={info.text} />}
        </h2>
        {status && <StatusLabel status={status} />}
      </div>
      <p className="-mt-2 text-xs text-muted">{scope}</p>
      {children}
    </section>
  );
}

function DatabaseCard({ d }: { d: AdminStorage['database'] }) {
  const queryClient = useQueryClient();
  const measure = useMutation({
    mutationFn: adminApi.measureStorage,
    onSuccess: (data) => queryClient.setQueryData(STORAGE_QUERY, data),
  });
  const [open, setOpen] = useState<Group['id'] | null>(null);
  const total = d.groups.reduce((sum, g) => sum + g.bytes, 0);
  // The change column once there is an earlier day to compare with.
  const changes = d.groups.some((g) => g.change !== null);
  const againAt = d.measureAgainAt;
  const change = changeText(d.change);
  return (
    <Card
      title={t.database}
      info={{ label: t.database, text: t.info.database }}
      status={d.size?.status ?? null}
      scope={
        <>
          {t.databaseScope} ·{' '}
          {d.measuredAt === null ? t.notMeasured : t.measured(when(d.measuredAt))}
        </>
      }
      testId="storage-database"
    >
      {d.size && (
        <div className="flex flex-col gap-2">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <GaugeFigures gauge={d.size} big />
            {change && <span className="text-sm text-muted">{change}</span>}
          </p>
          <GaugeBar gauge={d.size} />
        </div>
      )}
      {d.groups.length > 0 && (
        <>
          <Composition groups={d.groups} total={total} />
          <table className="w-full text-sm" data-testid="storage-groups">
            <thead className="text-start text-xs text-muted">
              <tr>
                <th scope="col" className="py-1 pe-2 text-start font-normal">
                  {t.type}
                </th>
                <th scope="col" className="py-1 pe-2 text-end font-normal">
                  {t.size}
                </th>
                <th scope="col" className="py-1 pe-2 text-end font-normal max-sm:hidden">
                  {t.share}
                </th>
                <th scope="col" className="py-1 pe-2 text-end font-normal max-md:hidden">
                  {t.rows}
                </th>
                {changes && (
                  <th scope="col" className="py-1 text-end font-normal max-sm:hidden">
                    {t.change30}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {d.groups.map((g) => {
                const expanded = open === g.id;
                const name = t.groups[g.id];
                return (
                  <Fragment key={g.id}>
                    <tr className="border-t border-border align-top">
                      <th scope="row" className="py-2 pe-2 text-start font-normal">
                        <span className="flex items-start gap-2">
                          <span className="pt-1">
                            <Swatch id={g.id} />
                          </span>
                          <span className="flex min-w-0 flex-col">
                            {g.tables.length > 0 ? (
                              <button
                                type="button"
                                className="flex w-fit items-center gap-1 text-start font-medium hover:text-accent"
                                aria-expanded={expanded}
                                aria-label={t.showTables(name)}
                                onClick={() => setOpen(expanded ? null : g.id)}
                              >
                                {name}
                                <span aria-hidden="true" className="text-xs text-muted">
                                  {expanded ? '▾' : '▸'}
                                </span>
                              </button>
                            ) : (
                              <span className="font-medium">{name}</span>
                            )}
                            <span className="text-xs text-muted">{t.groupScope[g.id]}</span>
                          </span>
                        </span>
                      </th>
                      <td className="py-2 pe-2 text-end whitespace-nowrap tabular-nums">
                        {formatSize(g.bytes)}
                      </td>
                      <td className="py-2 pe-2 text-end text-muted tabular-nums max-sm:hidden">
                        {total > 0 ? formatPercent((g.bytes / total) * 100) : '–'}
                      </td>
                      <td className="py-2 pe-2 text-end text-muted tabular-nums max-md:hidden">
                        {g.rows === null ? '' : formatCount(g.rows)}
                      </td>
                      {changes && (
                        <td className="py-2 text-end whitespace-nowrap text-muted tabular-nums max-sm:hidden">
                          {changeText(g.change) ?? ''}
                        </td>
                      )}
                    </tr>
                    {expanded &&
                      g.tables.map((tb) => (
                        <tr key={tb.name} className="text-xs text-muted">
                          <th
                            scope="row"
                            className="py-1 ps-5 pe-2 text-start font-mono font-normal"
                          >
                            {tb.name}
                          </th>
                          <td className="py-1 pe-2 text-end tabular-nums">
                            {formatSize(tb.bytes)}
                          </td>
                          <td className="py-1 pe-2 text-end tabular-nums max-sm:hidden">
                            {total > 0 ? formatPercent((tb.bytes / total) * 100) : '–'}
                          </td>
                          <td className="py-1 pe-2 text-end tabular-nums max-md:hidden">
                            {formatCount(tb.rows)}
                          </td>
                          {changes && <td className="max-sm:hidden" />}
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="text-xs text-muted">{t.estimate}</p>
        </>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          className={ghostButton}
          disabled={measure.isPending || againAt !== null}
          aria-busy={measure.isPending}
          onClick={() => measure.mutate()}
        >
          {measure.isPending ? t.measuring : t.measure}
        </button>
        {againAt !== null && (
          <span className="text-xs text-muted">
            {t.measureAgain(
              new Date(againAt).toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }),
            )}
          </span>
        )}
        {measure.isError && <span className="text-xs text-dontknow">{s.common.loadFailed}</span>}
      </div>
    </Card>
  );
}

/** One row of a repository's card: a name, its figures against a limit, and a thin bar. */
function RepoRow({
  label,
  gauge,
  note,
  children,
  testId,
}: {
  label: string;
  gauge: StorageGaugeView;
  note?: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-2" data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="flex items-baseline gap-x-2">
          <GaugeFigures gauge={gauge} />
          {gauge.status !== 'ok' && <StatusLabel status={gauge.status} />}
        </span>
      </div>
      <GaugeBar gauge={gauge} thin />
      {note && <p className="text-xs text-muted">{note}</p>}
      {children}
    </div>
  );
}

function RepoCard({ repo, measuredAt }: { repo: Repo; measuredAt: number }) {
  const name = repo.repo.split('/').at(-1) ?? repo.repo;
  const status = worstStatus(
    [repo.size, repo.artifacts?.total, repo.largestFile, repo.cache].flatMap((g) =>
      g ? [g.status] : [],
    ),
  );
  const change = changeText(repo.change);
  const filesTotal = repo.files.reduce((sum, f) => sum + f.bytes, 0);
  return (
    <Card
      title={<span className="truncate">{name}</span>}
      info={{ label: name, text: t.info.repo }}
      status={status}
      scope={
        <>
          {t.github} · {t.visibility[repo.visibility]} · {t.measured(when(measuredAt))}
        </>
      }
      testId={`storage-repo-${name}`}
    >
      <div className="flex flex-col gap-2">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <GaugeFigures gauge={repo.size} recommended big />
          {change && <span className="text-sm text-muted">{change}</span>}
        </p>
        <GaugeBar gauge={repo.size} />
      </div>
      {repo.files.length > 0 && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-border pt-2 text-sm">
          <dt className="font-medium">{t.filesNow}</dt>
          <dd className="text-end tabular-nums">{formatSize(filesTotal)}</dd>
          {repo.files.map((f) => (
            <Fragment key={f.name}>
              <dt className="ps-3 text-xs text-muted">{t.folders[f.name] ?? f.name}</dt>
              <dd className="text-end text-xs text-muted tabular-nums">{formatSize(f.bytes)}</dd>
            </Fragment>
          ))}
          {repo.history !== null && (
            <>
              <dt className="font-medium">{t.history}</dt>
              <dd className="text-end tabular-nums">{formatSize(repo.history)}</dd>
            </>
          )}
        </dl>
      )}
      {repo.largestFile && <RepoRow label={t.largestFile} gauge={repo.largestFile} />}
      {repo.artifacts && (
        <RepoRow
          label={t.artifacts}
          gauge={repo.artifacts.total}
          note={repo.artifacts.total.limit === null ? t.artifactsNoLimit : undefined}
          testId={`storage-artifacts-${name}`}
        >
          {repo.artifacts.kinds.length > 0 && (
            <ul className="flex flex-col gap-0.5 text-xs text-muted">
              {repo.artifacts.kinds.map((k) => (
                <li key={k.name} className="flex justify-between gap-3 ps-3">
                  <span>
                    {t.artifactKinds[k.name] ?? k.name} <span aria-hidden="true">×</span>
                    <span className="sr-only">: </span>
                    {k.count}
                  </span>
                  <span className="tabular-nums">{formatSize(k.bytes)}</span>
                </li>
              ))}
            </ul>
          )}
        </RepoRow>
      )}
      {repo.cache && <RepoRow label={t.cache} gauge={repo.cache} />}
    </Card>
  );
}

/** The figure nearest its limit, for the Dashboard row: "Database 0.4%". Null when none has one. */
export function storageHeadline(d: AdminStorage): { name: string; percent: number } | null {
  const all: { name: string; gauge: StorageGaugeView | null }[] = [
    { name: t.names.database, gauge: d.database.size },
  ];
  for (const r of d.github.repos) {
    const name = r.repo.split('/').at(-1) ?? r.repo;
    all.push(
      { name: t.names.repo(name), gauge: r.size },
      { name: t.names.artifacts(name), gauge: r.artifacts?.total ?? null },
      { name: t.names.largestFile(name), gauge: r.largestFile },
      { name: t.names.cache(name), gauge: r.cache },
    );
  }
  let best: { name: string; percent: number } | null = null;
  for (const { name, gauge } of all) {
    if (gauge?.percent === null || gauge?.percent === undefined) continue;
    if (!best || gauge.percent > best.percent) best = { name, percent: gauge.percent };
  }
  return best;
}

export function storageSummary(h: { name: string; percent: number }): string {
  return `${h.name} ${formatPercent(h.percent)}`;
}

/** "18/12/2026" from "2026-12-18". */
function shortDate(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** `/admin/storage` (D-294): what the app keeps where, by type, against each place's limits. */
export function StoragePage() {
  const back = useBackFrom();
  const q = useQuery({ queryKey: STORAGE_QUERY, queryFn: adminApi.storage });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Loading />;
  const d = q.data;
  const { github } = d;
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <PageTitle>{t.title}</PageTitle>
        <StatusLabel status={d.status} />
      </div>
      <DatabaseCard d={d.database} />
      {github.measuredAt === null ? (
        <p className="text-sm text-muted">{t.githubNever}</p>
      ) : (
        <>
          {github.stale && (
            <p className="text-sm text-hint" role="status">
              {t.githubStale(when(github.measuredAt))}
            </p>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            {github.repos.map((r) => (
              <RepoCard key={r.repo} repo={r} measuredAt={github.measuredAt!} />
            ))}
          </div>
        </>
      )}
      <Card
        title={t.unmeasured}
        info={null}
        status={null}
        scope={t.unmeasuredScope}
        testId="storage-unmeasured"
      >
        <ul className="flex flex-col gap-1 text-sm">
          <li>{t.events(UNMEASURED_RETENTION.events[d.plan])}</li>
          <li>{t.logs(UNMEASURED_RETENTION.logs[d.plan])}</li>
        </ul>
      </Card>
      <p className="text-sm text-muted">
        {t.limitsSource(shortDate(STORAGE_LIMITS_CHECKED))}{' '}
        {(['githubRepo', 'githubActions', 'cloudflareLogs', 'cloudflareEvents'] as const).map(
          (k, i) => (
            <span key={k}>
              {i > 0 && ' · '}
              <a
                href={STORAGE_LIMIT_SOURCES[k]}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline underline-offset-2"
              >
                {t.limitsLink[k]} <span aria-hidden="true">↗</span>
              </a>
            </span>
          ),
        )}
      </p>
    </div>
  );
}
