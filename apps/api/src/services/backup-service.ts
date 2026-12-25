import {
  BACKUP_KEPT_DAYS,
  BACKUP_KINDS,
  type AdminBackups,
  type AdminBackupsLive,
  type BackupKind,
  type BackupKindView,
  type BackupReport,
  type BackupRunView,
} from '@myvocab/contracts';
import type { TimeTravel } from '../lib/cloudflare-d1';
import type { PublicCache } from '../lib/public-cache';
import type { BackupRunRepository } from '../repositories/interfaces';
import type { SettingsService } from './settings-service';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** A kind is stale when its last success is older than this (daily jobs: 1.5 days; monthly: 35). */
export const BACKUP_STALE_MS: Record<BackupKind, number> = {
  content: 36 * HOUR,
  full: 36 * HOUR,
  restoreTest: 35 * DAY,
};

/** How far back Cloudflare keeps restore points (D1 Time Travel), per plan. */
export const TIME_TRAVEL_DAYS = { free: 7, paid: 30 } as const;

/** Runs are kept this long: the longest backup's window (the page lists each backup's own). */
export const BACKUP_RUN_RETENTION_MS = Math.max(...Object.values(BACKUP_KEPT_DAYS)) * DAY;

type Run = BackupRunView & { kind: BackupKind };

/** One kind's state from its runs (newest first) and its last success. Exported for tests. */
export function kindView(
  kind: BackupKind,
  runs: readonly Run[],
  lastSuccess: number | undefined,
  now: number,
): BackupKindView {
  const last = runs.find((r) => r.kind === kind) ?? null;
  return {
    lastSuccess: lastSuccess ?? null,
    last: last ? withoutKind(last) : null,
    stale: lastSuccess === undefined || now - lastSuccess > BACKUP_STALE_MS[kind],
  };
}

function withoutKind({ kind: _kind, ...run }: Run): BackupRunView {
  return run;
}

/** A backup's runs while its copies are still kept (BACKUP_KEPT_DAYS), newest first. */
function history(runs: readonly Run[], kind: 'content' | 'full', now: number): BackupRunView[] {
  const since = now - BACKUP_KEPT_DAYS[kind] * DAY;
  return runs.filter((r) => r.kind === kind && r.at >= since).map(withoutKind);
}

/** Red when the content or full backup is stale or failed last; yellow for the restore test. */
export function backupStatus(
  views: Record<BackupKind, BackupKindView>,
  timeTravel: AdminBackups['timeTravel']['status'],
): AdminBackups['status'] {
  const bad = (v: BackupKindView) => v.stale || v.last?.status === 'failed';
  if (bad(views.content) || bad(views.full)) return 'danger';
  if (bad(views.restoreTest) || timeTravel === 'error') return 'warn';
  return 'ok';
}

/**
 * Backups (PRD §7.12): the backup workflow in the private content repository reports each run
 * (counts only); the page shows what is backed up, when, how big, and whether anything is overdue.
 * The app never exports anything itself (§14.1).
 */
export class BackupService {
  constructor(
    private readonly deps: {
      runs: BackupRunRepository;
      /** null when the analytics token, account or database id isn't configured. */
      timeTravel: TimeTravel | null;
      settings: SettingsService;
      /** Kept an hour: the oldest restore point moves slowly. */
      cache: PublicCache;
      /** The report secret is set: the workflow can report. */
      configured: boolean;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** POST /api/internal/backups: one run, as the workflow reports it. */
  async record(report: BackupReport): Promise<void> {
    await this.deps.runs.add(report, this.now());
  }

  /** GET /api/admin/backups. */
  async report(): Promise<AdminBackups> {
    const now = this.now();
    const [settings, runs, lastSuccess] = await Promise.all([
      this.deps.settings.get(),
      this.deps.runs.since(now - BACKUP_RUN_RETENTION_MS),
      this.deps.runs.lastSuccess(),
    ]);
    const views = Object.fromEntries(
      BACKUP_KINDS.map((k) => [k, kindView(k, runs, lastSuccess[k], now)]),
    ) as Record<BackupKind, BackupKindView>;
    const retentionDays = TIME_TRAVEL_DAYS[settings['cloudflare.plan']];
    const oldest = now - retentionDays * DAY;
    let status: AdminBackups['timeTravel']['status'] = 'unknown';
    const { timeTravel } = this.deps;
    if (timeTravel) {
      try {
        const hour = Math.floor(now / HOUR);
        // An hour inside the window, so the answer doesn't flip as the oldest point moves.
        status = (await this.deps.cache(`timetravel:${retentionDays}:${hour}`, () =>
          timeTravel.hasRestorePoint(oldest + HOUR),
        ))
          ? 'ok'
          : 'error';
      } catch (error) {
        status = 'error';
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'time travel read failed',
            name: (error as Error).name,
          }),
        );
      }
    }
    const timeTravelView = { retentionDays, oldest, status };
    return {
      configured: this.deps.configured,
      status: backupStatus(views, status),
      content: { ...views.content, history: history(runs, 'content', now) },
      full: { ...views.full, history: history(runs, 'full', now) },
      restoreTest: views.restoreTest,
      timeTravel: timeTravelView,
    };
  }

  /**
   * GET /api/admin/backups/live: each content table's rows now. A count reads the whole table, so
   * only the Backups page asks (not the menu's dot or the Dashboard, on every admin load).
   */
  async live(): Promise<AdminBackupsLive> {
    return { live: await this.deps.runs.contentCounts() };
  }
}
