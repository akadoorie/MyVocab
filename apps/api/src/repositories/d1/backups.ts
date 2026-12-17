import type { BackupKind, BackupReport, BackupRunView } from '@myvocab/contracts';
import { desc, gte, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { backupRuns } from '../../db/schema';
import type { BackupRunRepository } from '../interfaces';

/** The content tables a content backup holds (PRD §7.12): what the admin builds by hand. */
export const CONTENT_TABLES = [
  'languages',
  'topics',
  'terms',
  'meanings',
  'meaning_glosses',
  'term_meanings',
  'term_topics',
  // Typed by hand too, waiting to become terms (D-274).
  'quick_terms',
  // Cards flagged to fix, with the admin's notes (D-281).
  'card_flags',
  // Meaning warnings marked "Reviewed" (D-290).
  'meaning_warning_reviews',
  'app_settings',
] as const;

function toRun(r: typeof backupRuns.$inferSelect): BackupRunView & { kind: BackupKind } {
  return {
    ...(r.details as Omit<BackupRunView, 'at' | 'status' | 'runId'>),
    kind: r.kind,
    status: r.status,
    ...(r.runId ? { runId: r.runId } : {}),
    at: r.at,
  };
}

export class D1BackupRunRepository implements BackupRunRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async add(report: BackupReport, at: number): Promise<void> {
    const { kind, status, runId, ...details } = report;
    await this.db
      .insert(backupRuns)
      .values({ kind, status, runId: runId ?? null, at, details })
      .onConflictDoNothing();
  }

  async since(since: number): Promise<(BackupRunView & { kind: BackupKind })[]> {
    const rows = await this.db
      .select()
      .from(backupRuns)
      .where(gte(backupRuns.at, since))
      .orderBy(desc(backupRuns.at))
      .all();
    return rows.map(toRun);
  }

  async latest(limit: number): Promise<(BackupRunView & { kind: BackupKind })[]> {
    // A few hundred rows at most (90 days of runs are kept).
    const rows = await this.db
      .select()
      .from(backupRuns)
      .orderBy(desc(backupRuns.at))
      .limit(limit)
      .all();
    return rows.map(toRun);
  }

  async lastSuccess(): Promise<Partial<Record<BackupKind, number>>> {
    const rows = await this.db
      .select({ kind: backupRuns.kind, at: sql<number>`max(${backupRuns.at})` })
      .from(backupRuns)
      .where(sql`${backupRuns.status} = 'ok'`)
      .groupBy(backupRuns.kind)
      .all();
    return Object.fromEntries(rows.map((r) => [r.kind, r.at]));
  }

  async contentCounts(): Promise<Record<string, number>> {
    // One batch: a count per table (the table names are fixed, never input).
    const results = await this.d1.batch<{ n: number }>(
      CONTENT_TABLES.map((t) => this.d1.prepare(`SELECT count(*) AS n FROM "${t}"`)),
    );
    return Object.fromEntries(CONTENT_TABLES.map((t, i) => [t, results[i]?.results[0]?.n ?? 0]));
  }
}
