import { sql } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert, runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import type { Actor } from '../interfaces';

export type MeaningReview = {
  key: string;
  meaningId: string;
  otherMeaningId: string | null;
  fingerprint: string;
};

/** Meaning warnings marked "Reviewed" (D-290). */
export class D1MeaningReviewRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  /** Every mark: by key, the fingerprint it was made with. */
  async all(): Promise<Map<string, string>> {
    const rows = await this.db.all<{ key: string; fingerprint: string }>(
      sql`SELECT key, fingerprint FROM meaning_warning_reviews`,
    );
    return new Map(rows.map((r) => [r.key, r.fingerprint]));
  }

  /** Marks the warning, or marks it again with what it is found from now. */
  async save(review: MeaningReview, details: object, actor: Actor, now: number): Promise<void> {
    await runBatch(this.d1, [
      sql`INSERT INTO meaning_warning_reviews
            (key, meaning_id, other_meaning_id, fingerprint, reviewed_by, reviewed_at)
          VALUES (${review.key}, ${review.meaningId}, ${review.otherMeaningId}, ${review.fingerprint},
                  ${actor?.userId ?? null}, ${now})
          ON CONFLICT (key) DO UPDATE SET fingerprint = excluded.fingerprint,
            reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`,
      auditInsert(
        {
          actor,
          action: 'meaningWarning.review',
          entityType: 'meaning',
          entityId: review.meaningId,
          details,
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
  }

  /** False when it wasn't marked. */
  async delete(key: string, actor: Actor, now: number): Promise<boolean> {
    const before = await this.db.get<{ meaning_id: string }>(
      sql`SELECT meaning_id FROM meaning_warning_reviews WHERE key = ${key}`,
    );
    if (!before) return false;
    const [result] = await runBatch(this.d1, [
      sql`DELETE FROM meaning_warning_reviews WHERE key = ${key}`,
      auditInsert(
        {
          actor,
          action: 'meaningWarning.unreview',
          entityType: 'meaning',
          entityId: before.meaning_id,
          details: { key },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }
}
