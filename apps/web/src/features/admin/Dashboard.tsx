import type { AdminSecrets, AdminStats } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AppVersion } from '../../components/AppVersion';
import { backState } from '../../components/BackLink';
import { api } from '../../lib/api';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { InfoTip } from './InfoTip';
import type { TermsLinkState } from './TermsPage';
import { ErrorState, Loading, PageTitle } from './ui';
import { STORAGE_QUERY, storageHeadline, storageSummary } from './StoragePage';
import { meterSummary, StatusLabel } from './UsagePage';

/**
 * A tile that opens a page looks like a button: raised, accent-tinted, with an arrow. One that only
 * shows a number is a flat panel with no border or shadow, so it never invites a click.
 */
const BUTTON_TILE =
  'rounded-[14px] border border-accent/60 bg-accent/20 shadow-md shadow-black/40 transition-colors hover:border-accent hover:bg-accent/30 active:translate-y-px active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const PLAIN_TILE = 'rounded-[14px] bg-surface/30';

function Stat({
  label,
  value,
  to,
  terms,
  info,
}: {
  label: string;
  value: number;
  to?: string;
  /** Filters the Terms list opens with. */
  terms?: TermsLinkState['terms'];
  /** "What is this?" (D-195). */
  info: string;
}) {
  const body = (
    <>
      <span className="text-3xl font-semibold">{value}</span>
      <span className="pe-6 text-sm text-muted">{label}</span>
    </>
  );
  const layout = 'relative flex flex-col gap-1 p-4';
  // Bottom corner, beside the tile's link rather than in it (a button can't be inside a link).
  const tip = <InfoTip label={label} text={info} align="end" className="absolute end-3 bottom-3" />;
  return to ? (
    <div className="relative">
      {/* The page it opens offers "← Back to Dashboard" (D-157). */}
      <Link
        to={to}
        state={{ ...backState(s.nav.dashboard, '/admin'), ...(terms ? { terms } : {}) }}
        className={`${layout} h-full ${BUTTON_TILE}`}
      >
        {body}
        <span aria-hidden="true" className="absolute end-3 top-3 text-accent rtl:-scale-x-100">
          →
        </span>
      </Link>
      {tip}
    </div>
  ) : (
    <div className={`${layout} ${PLAIN_TILE}`}>
      {body}
      {tip}
    </div>
  );
}

/** A Dashboard row that opens a page, with its "What is this?" beside the link. */
function RowWithTip({
  children,
  label,
  info,
}: {
  children: ReactNode;
  label: string;
  info: string;
}) {
  return (
    <div className="relative">
      {children}
      <InfoTip
        label={label}
        text={info}
        align="end"
        className="absolute end-10 top-1/2 -translate-y-1/2"
      />
    </div>
  );
}

/** "05/12/2026 17:01" in the admin's own time zone. */
export function deployedText(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * What is live (GET /api/version: no database, not counted). The top bar stays in place between
 * admin pages, so it's read once per visit; opening the Dashboard reads it again (to notice a new
 * deploy) and keeps showing the last answer meanwhile, so the line never blinks (D-221).
 */
export const liveVersionQuery = { queryKey: ['version'], queryFn: api.version } as const;

/**
 * What is live, both from the server: the deployed version and when it was deployed, under the
 * logo in the top bar on every admin page: "v1.293 05/12/2026 17:01" (D-286). Without a server
 * version (local), the page's own version, as on Home. Its line is kept while it loads, so the
 * top bar doesn't change height.
 */
export function LiveVersion() {
  const live = useQuery({ ...liveVersionQuery, staleTime: Infinity });
  const d = live.data;
  const deployed = d?.deployedAt && !Number.isNaN(Date.parse(d.deployedAt)) ? d.deployedAt : null;
  return (
    <p className="flex min-h-4 flex-wrap items-baseline gap-x-1.5 text-xs font-normal text-muted">
      {live.isPending ? null : d?.version ? (
        <span className="text-hint" data-testid="live-version">
          <span className="sr-only">{s.dashboard.liveVersion} </span>
          <span aria-hidden="true">v</span>
          {d.version}
        </span>
      ) : (
        <AppVersion />
      )}
      {/* Just the time, right of the version (D-286): "deployed" is for screen readers. */}
      {deployed && (
        <span>
          <span className="sr-only">{s.dashboard.deployed}: </span>
          <time dateTime={deployed}>{deployedText(deployed)}</time>
        </span>
      )}
    </p>
  );
}

/**
 * The usage row (FR-A1, FR-A82): the meter closest to its limit, linking to the Usage page. Its own
 * query, so a slow or failed Cloudflare read never holds up the counts; on failure it isn't shown.
 */
function UsageRow() {
  const usage = useQuery({ queryKey: ['admin', 'usage'], queryFn: adminApi.usage });
  const d = usage.data;
  if (!d) return null;
  const head = d.meters.find((m) => m.id === d.headline);
  if (!head) return null;
  const summary = d.status === 'ok' ? s.usage.highest(meterSummary(head)) : meterSummary(head);
  return (
    <RowWithTip label={s.usage.title} info={s.dashboard.info.usageRow}>
      <Link
        to="/admin/usage"
        state={backState(s.nav.dashboard, '/admin')}
        className={`flex flex-wrap items-center gap-x-2 py-3 ps-4 pe-4 text-sm ${BUTTON_TILE}`}
        data-testid="usage-row"
      >
        <span>{s.usage.title}:</span> <StatusLabel status={d.status} />{' '}
        <span className="pe-8 text-muted">· {summary}</span>
        <span aria-hidden="true" className="ms-auto text-accent rtl:-scale-x-100">
          →
        </span>
      </Link>
    </RowWithTip>
  );
}

/**
 * The storage row (D-294): the worst status and the figure nearest its limit, linking to the
 * Storage page. Its own query, like the usage row; on failure it isn't shown.
 */
function StorageRow() {
  const q = useQuery({ queryKey: STORAGE_QUERY, queryFn: adminApi.storage });
  const d = q.data;
  if (!d) return null;
  const head = storageHeadline(d);
  const summary = !head
    ? s.storage.rowNever
    : d.status === 'ok'
      ? s.usage.highest(storageSummary(head))
      : storageSummary(head);
  return (
    <RowWithTip label={s.storage.title} info={s.dashboard.info.storageRow}>
      <Link
        to="/admin/storage"
        state={backState(s.nav.dashboard, '/admin')}
        className={`flex flex-wrap items-center gap-x-2 py-3 ps-4 pe-4 text-sm ${BUTTON_TILE}`}
        data-testid="storage-row"
      >
        <span>{s.storage.title}:</span> <StatusLabel status={d.status} />{' '}
        <span className="pe-8 text-muted">· {summary}</span>
        <span aria-hidden="true" className="ms-auto text-accent rtl:-scale-x-100">
          →
        </span>
      </Link>
    </RowWithTip>
  );
}

/**
 * The backups row (PRD §7.12): overall status and when the content was last backed up, linking to
 * the Backups page. Its own query, like the usage row; on failure it isn't shown.
 */
function BackupsRow() {
  const q = useQuery({ queryKey: ['admin', 'backups'], queryFn: adminApi.backups });
  const d = q.data;
  if (!d) return null;
  const last = d.content.lastSuccess;
  return (
    <RowWithTip label={s.backups.title} info={s.dashboard.info.backupsRow}>
      <Link
        to="/admin/backups"
        state={backState(s.nav.dashboard, '/admin')}
        className={`flex flex-wrap items-center gap-x-2 py-3 ps-4 pe-4 text-sm ${BUTTON_TILE}`}
        data-testid="backups-row"
      >
        <span>{s.backups.title}:</span> <StatusLabel status={d.status} />{' '}
        <span className="pe-8 text-muted">
          ·{' '}
          {last === null
            ? s.backups.rowNever
            : s.backups.rowContent(deployedText(new Date(last).toISOString()))}
        </span>
        <span aria-hidden="true" className="ms-auto text-accent rtl:-scale-x-100">
          →
        </span>
      </Link>
    </RowWithTip>
  );
}

/**
 * The secrets row (D-223): a missing secret first, else the token that expires soonest, else
 * "all set". Its own query (the menu's dot shares it).
 */
export function secretsSummary(d: AdminSecrets, now: number): string {
  const t = s.secrets;
  const missing = d.secrets.find((v) => v.set === false);
  if (missing) return t.rowMissing(t.items[missing.id].name);
  const dated = d.secrets
    .flatMap((v) => {
      if (v.expires === 'inactive') return [{ id: v.id, at: now }];
      if (!v.expires || v.expires === 'never') return [];
      return [{ id: v.id, at: Date.parse(v.expires) }];
    })
    .sort((a, b) => a.at - b.at)[0];
  if (!dated) return t.rowAllSet;
  return t.rowNext(t.items[dated.id].name, Math.ceil((dated.at - now) / 86_400_000));
}

function SecretsRow() {
  const q = useQuery({ queryKey: ['admin', 'secrets'], queryFn: adminApi.secrets });
  const [now] = useState(() => Date.now());
  const d = q.data;
  if (!d) return null;
  return (
    <RowWithTip label={s.secrets.title} info={s.dashboard.info.secretsRow}>
      <Link
        to="/admin/secrets"
        state={backState(s.nav.dashboard, '/admin')}
        className={`flex flex-wrap items-center gap-x-2 py-3 ps-4 pe-4 text-sm ${BUTTON_TILE}`}
        data-testid="secrets-row"
      >
        <span>{s.secrets.title}:</span> <StatusLabel status={d.status} />{' '}
        <span className="pe-8 text-muted">· {secretsSummary(d, now)}</span>
        <span aria-hidden="true" className="ms-auto text-accent rtl:-scale-x-100">
          →
        </span>
      </Link>
    </RowWithTip>
  );
}

/** The hourly job is late after this long (it runs every hour). */
const JOB_LATE_MS = 2 * 60 * 60_000;

/**
 * The hourly job's line (FR-A2): when it last ran, red when it's over 2 hours ago or a step failed
 * (the Trash purge, the counters' clean-up and the privacy page's deletion times depend on it).
 */
export function HourlyJobLine({
  job,
  deployedAt = null,
  now: fixedNow,
}: {
  job: AdminStats['hourlyJob'];
  /** When the running version was deployed (ISO): before its first run, the line only waits. */
  deployedAt?: string | null;
  /** Tests: the time to judge it at. */
  now?: number;
}) {
  // The time the Dashboard was opened (read once, not on every render).
  const [openedAt] = useState(() => Date.now());
  const now = fixedNow ?? openedAt;
  const d = s.dashboard;
  const deployed = deployedAt ? Date.parse(deployedAt) : NaN;
  // Just deployed and no run since: the first one comes on the hour, so it's no alarm yet.
  const waiting =
    !Number.isNaN(deployed) && now - deployed < JOB_LATE_MS && (!job || job.finishedAt < deployed);
  const late = !waiting && (!job || now - job.finishedAt > JOB_LATE_MS || job.failed.length > 0);
  const minutes = job ? Math.floor((now - job.finishedAt) / 60_000) : 0;
  const ago = minutes < 120 ? d.minutesAgo(minutes) : d.hoursAgo(Math.floor(minutes / 60));
  const steps = job?.failed.map((step) => d.steps[step] ?? step).join(', ');
  return (
    <p className="flex flex-wrap items-center gap-x-2 px-1 text-sm" data-testid="hourly-job">
      <span className="inline-flex items-center gap-1">
        {d.hourlyJob}:
        <InfoTip label={d.hourlyJob} text={d.hourlyJobInfo} />
      </span>{' '}
      {!waiting && <StatusLabel status={late ? 'danger' : 'ok'} />}{' '}
      <span className={late ? 'text-dontknow' : 'text-muted'}>
        {waiting ? d.waitingFirstRun : <>· {job ? d.lastRun(ago) : d.neverRun}</>}
        {!waiting && job && job.failed.length > 0 && ` · ${d.failedSteps(steps ?? '')}`}
      </span>
    </p>
  );
}

/** `/admin` (FR-A1). */
export function Dashboard() {
  const stats = useQuery({ queryKey: ['admin', 'stats'], queryFn: adminApi.stats });
  const languages = useQuery({ queryKey: ['admin', 'languages'], queryFn: adminApi.languages });
  // Read again on each visit: a deploy since the admin was opened shows here and in the top bar.
  const live = useQuery(liveVersionQuery).data;
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;
  if (!stats.data) return <Loading />;
  const d = stats.data;
  // The version this page was built with (D-032); absent in unit tests and without git.
  const pageVersion = import.meta.env.VITE_APP_VERSION;
  const name = (code: string) =>
    languages.data?.languages.find((l) => l.code === code)?.name ?? code;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <PageTitle>{s.dashboard.title}</PageTitle>
          {/* This page was loaded before (or after) the version that is live: say so. */}
          {live?.version && pageVersion && live.version !== pageVersion && (
            <p role="status" className="flex flex-wrap items-center gap-x-3 text-sm text-again">
              {s.dashboard.otherVersion(pageVersion, live.version)}
              <button
                type="button"
                className="cursor-pointer underline"
                onClick={() => window.location.reload()}
              >
                {s.dashboard.refresh}
              </button>
            </p>
          )}
        </div>
      </div>
      <UsageRow />
      <StorageRow />
      <BackupsRow />
      <SecretsRow />
      <HourlyJobLine job={d.hourlyJob} deployedAt={live?.deployedAt ?? null} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label={s.dashboard.terms}
          value={d.terms.total}
          to="/admin/terms"
          info={s.dashboard.info.terms}
        />
        <Stat
          label={s.dashboard.notCards}
          value={d.terms.notCards}
          info={s.dashboard.info.notCards}
        />
        <Stat
          label={s.dashboard.awaitingApproval}
          value={d.terms.awaitingApproval}
          info={s.dashboard.info.awaitingApproval}
        />
        <Stat
          label={s.dashboard.multipleMeanings}
          value={d.terms.multipleMeanings}
          info={s.dashboard.info.multipleMeanings}
        />
        <Stat
          label={s.dashboard.sampleSet}
          value={d.terms.sampleSet}
          to="/admin/terms"
          info={s.dashboard.info.sampleSet}
        />
        <Stat
          label={s.dashboard.users}
          value={d.users.total}
          to="/admin/users"
          info={s.dashboard.info.users}
        />
        <Stat label={s.dashboard.admins} value={d.users.admins} info={s.dashboard.info.admins} />
        <Stat
          label={s.dashboard.trash}
          value={d.trash}
          to="/admin/trash"
          info={s.dashboard.info.trash}
        />
        <Stat
          label={s.dashboard.limitEvents}
          value={d.limitEvents24h}
          to="/admin/audit"
          info={s.dashboard.info.limitEvents}
        />
      </div>
      {/* What can never reach a learner (D-301): each box opens the list to fix it. */}
      <section aria-labelledby="unused-data">
        <h2 id="unused-data" className="mb-3 flex items-center gap-1.5 text-lg font-semibold">
          {s.dashboard.unused.title}
          <InfoTip label={s.dashboard.unused.title} text={s.dashboard.unused.help} />
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label={s.dashboard.unused.cardsNotDealt}
            value={d.unused.cardsNotDealt}
            to="/admin/terms"
            terms={{ gap: 'on_no_card', isCard: 'true' }}
            info={s.dashboard.unused.info.cardsNotDealt}
          />
          <Stat
            label={s.dashboard.unused.otherNoCard}
            value={d.unused.otherNoCard}
            to="/admin/terms"
            terms={{ gap: 'on_no_card', isCard: 'false' }}
            info={s.dashboard.unused.info.otherNoCard}
          />
          <Stat
            label={s.dashboard.unused.unusedMeaning}
            value={d.unused.unusedMeaning}
            to="/admin/terms"
            terms={{ gap: 'unused_meaning' }}
            info={s.dashboard.unused.info.unusedMeaning}
          />
          <Stat
            label={s.dashboard.unused.emptyTopics}
            value={d.unused.emptyTopics}
            to="/admin/topics"
            info={s.dashboard.unused.info.emptyTopics}
          />
        </div>
      </section>
      <section className={`p-5 ${PLAIN_TILE}`}>
        {/* Its explanation moved into the tip, like every other box (D-195). */}
        <h2 className="mb-3 flex items-center gap-1.5 text-lg font-semibold">
          {s.dashboard.sampleByDirection}
          <InfoTip label={s.dashboard.sampleByDirection} text={s.dashboard.sampleByDirectionHelp} />
        </h2>
        <ul className="grid max-w-sm gap-2">
          {d.terms.sampleByDirection.map((row) => (
            <li
              key={`${row.langSource}-${row.langTarget}`}
              className="flex justify-between gap-3 text-sm"
            >
              <span>
                {name(row.langSource)} → {name(row.langTarget)}
              </span>
              <span className={`font-semibold ${row.count < 5 ? 'text-dontknow' : ''}`}>
                {row.count}
              </span>
            </li>
          ))}
        </ul>
      </section>
      {d.terms.byLang.length > 0 && (
        <section className={`p-5 ${PLAIN_TILE}`}>
          <h2 className="mb-3 flex items-center gap-1.5 text-lg font-semibold">
            {s.dashboard.byLanguage}
            <InfoTip label={s.dashboard.byLanguage} text={s.dashboard.byLanguageInfo} />
          </h2>
          <ul className="grid max-w-sm gap-2">
            {d.terms.byLang.map((row) => (
              <li key={row.lang} className="flex justify-between gap-3 text-sm">
                <span>{name(row.lang)}</span>
                <span className="font-semibold">{row.count}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
