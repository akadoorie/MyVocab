import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { jobStatus } from '../db/schema';
import type { TermAdminService } from './admin/term-admin-service';
import type { DerivedDataService } from './derived-data-service';
import { analyticsMessage } from '../lib/cloudflare-analytics';
import type { LearnerStatsService } from './learner-stats-service';
import { BACKUP_RUN_RETENTION_MS } from './backup-service';
import type { StorageService } from './storage-service';
import type { UsageService } from './usage-service';
import { dayPeriod, hourPeriod } from './usage-limit-service';
import { dailyLimitFields } from '../lib/daily-limit';

const HOUR = 60 * 60 * 1000;
/** Usage counters are kept 48 hours (PRD §11.1)… */
export const USAGE_RETENTION_MS = 48 * HOUR;
/** …except a learner's daily card counter: 31 days, for active learners this month (FR-A86). */
export const LEARNER_DAY_RETENTION_MS = 31 * 24 * HOUR;
/**
 * Audit entries about users and guests (limit hits, account deletion, role, ban and saved-limit
 * changes) are kept 30 days (FR-A72; the privacy page says one month). Admin and content history stays.
 */
export const AUDIT_RETENTION_MS = 30 * 24 * HOUR;
const USER_AUDIT_ENTITY_TYPES = ['usage', 'user'];

type HourlyResult = {
  purged: number;
  rebuilt: number;
  usageRows: number;
  auditRows: number;
  sessions: number;
  /** Usage rows written; null when that step failed (it never stops the others). */
  usageDaily: number | null;
  /** Learner statistics rows written; null when that step failed. */
  learnerDaily: number | null;
  /** The database measured for the Storage page (once a UTC day, D-294); null when that failed. */
  storage: boolean | null;
  /** How long each step took (ms), to see which one grows (D-217). */
  ms: {
    purge: number;
    derived: number;
    cleanup: number;
    usage: number;
    learners: number;
    storage: number;
  };
};

/**
 * The hourly Cron Trigger (PRD FR-A23, §11.1–11.2): Trash purge, unfinished derived-data rebuilds,
 * counter, audit and session cleanup, and the daily numbers of the Usage page (FR-A83), the
 * Learners page (FR-A86) and the Storage page (D-294).
 */
export class MaintenanceService {
  constructor(
    private readonly deps: {
      db: Db;
      terms: TermAdminService;
      derived: DerivedDataService;
      usage?: UsageService;
      learners?: LearnerStatsService;
      storage?: StorageService;
      now?: () => number;
    },
  ) {}

  /**
   * The whole hourly run. Its outcome is kept in `job_status` (FR-A2): when it ran and which steps
   * failed, also when a step throws and ends the run early.
   */
  async hourly(): Promise<HourlyResult> {
    const now = (this.deps.now ?? Date.now)();
    const failed: string[] = [];
    try {
      return await this.steps(now, failed);
    } catch (error) {
      failed.push('cleanup');
      throw error;
    } finally {
      await this.deps.db
        .insert(jobStatus)
        .values({
          job: 'hourly',
          startedAt: now,
          finishedAt: (this.deps.now ?? Date.now)(),
          failed,
        })
        .onConflictDoUpdate({
          target: jobStatus.job,
          set: {
            startedAt: now,
            finishedAt: (this.deps.now ?? Date.now)(),
            failed,
          },
        })
        .catch(() => undefined); // recording the run never hides the run's own result
    }
  }

  private async steps(now: number, failed: string[]): Promise<HourlyResult> {
    const clock = this.deps.now ?? Date.now;
    let mark = clock();
    /** The time since the last call (ms): each step's duration. */
    const lap = () => {
      const t = clock();
      const ms = t - mark;
      mark = t;
      return ms;
    };
    const purged = await this.deps.terms.purgeExpired();
    const purgeMs = lap();
    const rebuilt = await this.deps.derived.refreshPending();
    const derivedMs = lap();
    const cutoff = now - USAGE_RETENTION_MS;
    // Periods sort as text: 'h:2026-11-16T14', 'd:2026-11-16', 'saved:2026-11-16'; each range
    // starts at its prefix, so the period index is used.
    const usage = await this.deps.db.run(sql`
      DELETE FROM usage_counters
      WHERE (period >= 'h:' AND period < ${hourPeriod(cutoff)})
         OR (period >= 'd:' AND period < ${dayPeriod(cutoff)} AND subject NOT LIKE 'user:%')
         OR (period >= 'd:' AND period < ${dayPeriod(now - LEARNER_DAY_RETENTION_MS)})
         OR (period >= 'saved:' AND period < ${`saved:${new Date(cutoff).toISOString().slice(0, 10)}`})
    `);
    const audit = await this.deps.db.run(sql`
      DELETE FROM audit_log
      WHERE created_at < ${now - AUDIT_RETENTION_MS}
        AND entity_type IN (SELECT value FROM json_each(${JSON.stringify(USER_AUDIT_ENTITY_TYPES)}))
    `);
    const sessions = await this.deps.db.run(sql`DELETE FROM session WHERE expires_at < ${now}`);
    await this.deps.db.run(
      sql`DELETE FROM backup_runs WHERE at < ${now - BACKUP_RUN_RETENTION_MS}`,
    );
    await this.deps.db.run(sql`DELETE FROM verification WHERE expires_at < ${now}`);
    const cleanupMs = lap();
    let usageDaily: number | null = 0;
    if (this.deps.usage) {
      try {
        usageDaily = await this.deps.usage.snapshot();
      } catch (error) {
        usageDaily = null;
        failed.push('usage');
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'usage snapshot failed',
            name: (error as Error).name,
            ...dailyLimitFields(error),
            message: analyticsMessage(error),
          }),
        );
      }
    }
    const usageMs = lap();
    let learnerDaily: number | null = 0;
    if (this.deps.learners) {
      try {
        learnerDaily = await this.deps.learners.snapshot();
      } catch (error) {
        learnerDaily = null;
        failed.push('learners');
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'learner snapshot failed',
            name: (error as Error).name,
            ...dailyLimitFields(error),
          }),
        );
      }
    }
    const learnersMs = lap();
    let storage: boolean | null = false;
    if (this.deps.storage) {
      try {
        storage = await this.deps.storage.daily();
      } catch (error) {
        storage = null;
        failed.push('storage');
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'storage measurement failed',
            name: (error as Error).name,
            ...dailyLimitFields(error),
          }),
        );
      }
    }
    return {
      purged,
      rebuilt,
      usageRows: usage.meta.changes,
      auditRows: audit.meta.changes,
      sessions: sessions.meta.changes,
      usageDaily,
      learnerDaily,
      storage,
      ms: {
        purge: purgeMs,
        derived: derivedMs,
        cleanup: cleanupMs,
        usage: usageMs,
        learners: learnersMs,
        storage: lap(),
      },
    };
  }
}
