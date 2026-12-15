import type { QuickTerm } from '@myvocab/contracts';
import type { TextDir } from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert, runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import type { Actor } from '../interfaces';

type QuickTermDbRow = {
  id: string;
  lang: string;
  dir: TextDir;
  text: string;
  note: string | null;
  created_at: number;
  term_id: string | null;
  term_text: string | null;
};

export type NewQuickTerm = {
  id: string;
  lang: string;
  text: string;
  note: string | null;
  lettersText: string;
};

/** Deletes a quick term inside another batch (a term made from it, D-274). */
export const deleteQuickTerm = (id: string): SQL => sql`DELETE FROM quick_terms WHERE id = ${id}`;

/** Quick terms (D-274): the admin's pool of terms to define later. */
export class D1QuickTermRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  /** Newest first, each with a live term of the same letters, if any (`ix_terms_letters`). */
  async list(): Promise<QuickTerm[]> {
    const rows = await this.db.all<QuickTermDbRow>(sql`
      SELECT q.id, q.lang, l.dir, q.text, q.note, q.created_at, t.id AS term_id, t.text AS term_text
      FROM quick_terms AS q
      JOIN languages AS l ON l.code = q.lang
      LEFT JOIN terms AS t ON t.id = (
        SELECT id FROM terms
        WHERE lang = q.lang AND letters_text = q.letters_text AND deleted_at IS NULL
        ORDER BY created_at LIMIT 1
      )
      ORDER BY q.created_at DESC, q.rowid DESC`);
    return rows.map((r) => ({
      id: r.id,
      lang: r.lang,
      dir: r.dir,
      text: r.text,
      note: r.note,
      createdAt: r.created_at,
      existingTerm: r.term_id && r.term_text ? { termId: r.term_id, text: r.term_text } : null,
    }));
  }

  /**
   * Adds one unless `max` are waiting; false when the pool is full. A second entry with the same
   * letters breaks `ux_quick_terms_letters` (the caller turns that into a 409).
   */
  async insert(row: NewQuickTerm, max: number, actor: Actor, now: number): Promise<boolean> {
    const [result] = await runBatch(this.d1, [
      sql`INSERT INTO quick_terms (id, lang, text, note, letters_text, created_by, created_at)
          SELECT ${row.id}, ${row.lang}, ${row.text}, ${row.note}, ${row.lettersText},
                 ${actor?.userId ?? null}, ${now}
          WHERE (SELECT COUNT(*) FROM quick_terms) < ${max}`,
      auditInsert(
        {
          actor,
          action: 'quickTerm.create',
          entityType: 'quickTerm',
          entityId: row.id,
          details: { after: { lang: row.lang, text: row.text, note: row.note } },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  /** Its own fields; undefined when there is no such entry. */
  get(id: string) {
    return this.db.get<{ lang: string; text: string; note: string | null }>(
      sql`SELECT lang, text, note FROM quick_terms WHERE id = ${id}`,
    );
  }

  /**
   * Its text (and letters key) and note; false when there was no such entry. Letters another entry
   * of its language has break `ux_quick_terms_letters` (the caller turns that into a 409).
   */
  async update(
    id: string,
    row: { text: string; note: string | null; lettersText: string },
    before: { lang: string; text: string; note: string | null },
    actor: Actor,
    now: number,
  ): Promise<boolean> {
    const [result] = await runBatch(this.d1, [
      sql`UPDATE quick_terms SET text = ${row.text}, note = ${row.note},
            letters_text = ${row.lettersText}
          WHERE id = ${id}`,
      auditInsert(
        {
          actor,
          action: 'quickTerm.update',
          entityType: 'quickTerm',
          entityId: id,
          details: {
            before: { text: before.text, note: before.note },
            after: { text: row.text, note: row.note },
          },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  /** False when there was no such entry. */
  async delete(id: string, actor: Actor, now: number): Promise<boolean> {
    const before = await this.get(id);
    if (!before) return false;
    const [result] = await runBatch(this.d1, [
      deleteQuickTerm(id),
      auditInsert(
        {
          actor,
          action: 'quickTerm.delete',
          entityType: 'quickTerm',
          entityId: id,
          details: { before },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }
}
