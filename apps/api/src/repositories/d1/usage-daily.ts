import { USAGE_METRICS, type UsageDay, type UsageMetric } from '@myvocab/core';
import { desc, gte, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { usageDaily } from '../../db/schema';
import type { UsageDailyRepository } from '../interfaces';

/** D1 accepts at most 100 bound values per statement: 4 per row → 25 rows a statement. */
const ROWS_PER_STATEMENT = 25;

export class D1UsageDailyRepository implements UsageDailyRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async upsert(days: readonly UsageDay[], now: number): Promise<number> {
    const rows = days.flatMap((d) =>
      USAGE_METRICS.filter((m) => typeof d[m] === 'number' && Number.isFinite(d[m])).map(
        (metric) => ({ day: d.day, metric, value: d[metric]!, updatedAt: now }),
      ),
    );
    if (rows.length === 0) return 0;
    const statements = [];
    for (let i = 0; i < rows.length; i += ROWS_PER_STATEMENT) {
      statements.push(
        this.db
          .insert(usageDaily)
          .values(rows.slice(i, i + ROWS_PER_STATEMENT))
          .onConflictDoUpdate({
            target: [usageDaily.day, usageDaily.metric],
            set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` },
          }),
      );
    }
    await this.db.batch(statements as [(typeof statements)[0], ...typeof statements]);
    return rows.length;
  }

  async since(since: string): Promise<UsageDay[]> {
    const rows = await this.db
      .select({ day: usageDaily.day, metric: usageDaily.metric, value: usageDaily.value })
      .from(usageDaily)
      .where(gte(usageDaily.day, since))
      .all();
    const days = new Map<string, UsageDay>();
    const known = new Set<string>(USAGE_METRICS);
    for (const r of rows) {
      if (!known.has(r.metric)) continue;
      const d = days.get(r.day) ?? days.set(r.day, { day: r.day }).get(r.day)!;
      d[r.metric as UsageMetric] = r.value;
    }
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  async latestDay(): Promise<string | null> {
    const row = await this.db
      .select({ day: usageDaily.day })
      .from(usageDaily)
      .orderBy(desc(usageDaily.day))
      .limit(1)
      .get();
    return row?.day ?? null;
  }

  async databaseSize(): Promise<number | null> {
    const res = await this.d1.prepare('SELECT 1').run();
    const size = (res.meta as { size_after?: number }).size_after;
    return typeof size === 'number' && size > 0 ? size : null;
  }
}
