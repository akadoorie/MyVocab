import type { CardFlag } from '@myvocab/contracts';
import { readStoredCard, type ReadyCard, type TextDir } from '@myvocab/core';
import { sql } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert, runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import type { Actor } from '../interfaces';

type CardFlagDbRow = {
  term_id: string;
  lang: string;
  dir: TextDir;
  text: string;
  lang_target: string;
  note: string | null;
  created_at: number;
};

export type CardFlagKey = { termId: string; langTarget: string };

/** Cards to fix (D-281): cards the admin flagged in a practice, with a note. */
export class D1CardFlagRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  /** Newest first; a term in the Trash keeps its flags but isn't listed until it is restored. */
  async list(): Promise<CardFlag[]> {
    const rows = await this.db.all<CardFlagDbRow>(sql`
      SELECT f.term_id, t.lang, l.dir, t.text, f.lang_target, f.note, f.created_at
      FROM card_flags AS f
      JOIN terms AS t ON t.id = f.term_id AND t.deleted_at IS NULL
      JOIN languages AS l ON l.code = t.lang
      ORDER BY f.created_at DESC, f.term_id, f.lang_target`);
    return rows.map((r) => ({
      termId: r.term_id,
      lang: r.lang,
      dir: r.dir,
      text: r.text,
      langTarget: r.lang_target,
      note: r.note,
      createdAt: r.created_at,
    }));
  }

  /** Its note; undefined when the card isn't flagged. */
  get(key: CardFlagKey) {
    return this.db.get<{ note: string | null }>(
      sql`SELECT note FROM card_flags WHERE term_id = ${key.termId} AND lang_target = ${key.langTarget}`,
    );
  }

  /** The term's language when it is live (not in the Trash); undefined otherwise. */
  async liveTermLang(termId: string): Promise<string | undefined> {
    const row = await this.db.get<{ lang: string }>(
      sql`SELECT lang FROM terms WHERE id = ${termId} AND deleted_at IS NULL`,
    );
    return row?.lang;
  }

  /**
   * Flags the card, or changes the note of a card already flagged (it keeps its place in the
   * list). A new flag is added only while fewer than `max` are kept; false when it wasn't.
   */
  async save(
    key: CardFlagKey,
    note: string | null,
    before: { note: string | null } | undefined,
    max: number,
    actor: Actor,
    now: number,
  ): Promise<boolean> {
    const [result] = await runBatch(this.d1, [
      sql`INSERT INTO card_flags (term_id, lang_target, note, created_by, created_at)
          SELECT ${key.termId}, ${key.langTarget}, ${note}, ${actor?.userId ?? null}, ${now}
          WHERE (SELECT COUNT(*) FROM card_flags) < ${max}
             OR EXISTS (SELECT 1 FROM card_flags
                        WHERE term_id = ${key.termId} AND lang_target = ${key.langTarget})
          ON CONFLICT (term_id, lang_target) DO UPDATE SET note = excluded.note`,
      auditInsert(
        {
          actor,
          action: before ? 'cardFlag.update' : 'cardFlag.create',
          entityType: 'cardFlag',
          entityId: key.termId,
          details: {
            langTarget: key.langTarget,
            ...(before ? { before: { note: before.note } } : {}),
            after: { note },
          },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  /** False when the card wasn't flagged. */
  async delete(key: CardFlagKey, actor: Actor, now: number): Promise<boolean> {
    const before = await this.get(key);
    if (!before) return false;
    const [result] = await runBatch(this.d1, [
      sql`DELETE FROM card_flags WHERE term_id = ${key.termId} AND lang_target = ${key.langTarget}`,
      auditInsert(
        {
          actor,
          action: 'cardFlag.delete',
          entityType: 'cardFlag',
          entityId: key.termId,
          details: { langTarget: key.langTarget, before },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  /** The term's ready card for this target, as rebuilt after its last change; null when none. */
  async readyCard(key: CardFlagKey): Promise<ReadyCard | null> {
    const row = await this.db.get<{ card: string }>(
      sql`SELECT c.card FROM term_cards AS c
          JOIN terms AS t ON t.id = c.term_id AND t.deleted_at IS NULL
          WHERE c.term_id = ${key.termId} AND c.lang_target = ${key.langTarget}`,
    );
    return row ? readStoredCard(row.card, key.termId) : null;
  }
}
