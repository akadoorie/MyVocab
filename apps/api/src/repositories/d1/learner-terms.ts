import { searchWords, type ReadyCard } from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../../db/client';
import type { TopicRef } from '../interfaces';
import { topicsForTerms } from './terms';

/**
 * A learner's known terms and saved cards (PRD §6.4–6.7): one row per term and direction. Terms in
 * Trash are hidden and come back when restored (FR-L63). `userId` always comes from the session.
 */

export type LearnerListKind = 'known' | 'saved';
export type LearnerFilter = {
  q?: string | undefined;
  lang?: string | undefined;
  langTarget?: string | undefined;
  topicId?: number | undefined;
};
export type LearnerSort = 'newest' | 'oldest' | 'az';
/** Position after the last row: the sort value, then term id and target language. */
export type LearnerCursor = { key: number | string; termId: string; langTarget: string };

export type LearnerRow = {
  termId: string;
  text: string;
  normalizedText: string;
  lang: string;
  langTarget: string;
  at: number;
  knownInRound: number | null;
  card: ReadyCard | null;
};

const MAX_CHAR = String.fromCodePoint(0x10ffff);

const SOURCES: Record<LearnerListKind, { table: SQL; at: SQL; round: SQL }> = {
  known: { table: sql`user_known_terms`, at: sql`k.known_at`, round: sql`k.known_in_round` },
  saved: { table: sql`user_saved_cards`, at: sql`k.saved_at`, round: sql`NULL` },
};

/**
 * Every query word must start a word of the term or of one of its translations (FR-L61), using the
 * search words (PRD §11.2).
 */
function searchCondition(q: string, langs: readonly string[]): SQL {
  const words = searchWords(q);
  // Only punctuation or symbols: nothing can match (wildcards are never wildcards).
  if (words.length === 0) return sql`0`;
  const langList = JSON.stringify(langs);
  return sql.join(
    words.map((w) => {
      const match = sql`sw.lang IN (SELECT value FROM json_each(${langList})) AND sw.word >= ${w} AND sw.word < ${w + MAX_CHAR}`;
      return sql`(t.id IN (SELECT sw.term_id FROM term_search_words AS sw WHERE ${match})
        OR t.id IN (SELECT mine.term_id FROM term_search_words AS sw
          JOIN term_meanings AS other ON other.term_id = sw.term_id
          JOIN term_meanings AS mine ON mine.meaning_id = other.meaning_id
          WHERE ${match}))`;
    }),
    sql` AND `,
  );
}

function conditions(
  kind: LearnerListKind,
  userId: string,
  f: LearnerFilter,
  langs: readonly string[],
): SQL[] {
  const conds: SQL[] = [sql`k.user_id = ${userId}`, sql`t.deleted_at IS NULL`];
  if (f.lang) conds.push(sql`t.lang = ${f.lang}`);
  if (f.langTarget) conds.push(sql`k.lang_target = ${f.langTarget}`);
  if (f.topicId !== undefined) {
    conds.push(
      sql`EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id AND tt.topic_id = ${f.topicId})`,
    );
  }
  if (f.q) {
    const search = searchCondition(f.q, langs);
    if (search) conds.push(search);
  }
  void kind;
  return conds;
}

function order(kind: LearnerListKind, sort: LearnerSort): SQL {
  const at = SOURCES[kind].at;
  switch (sort) {
    case 'newest':
      return sql`${at} DESC, k.term_id DESC, k.lang_target DESC`;
    case 'oldest':
      return sql`${at} ASC, k.term_id ASC, k.lang_target ASC`;
    case 'az':
      return sql`t.normalized_text ASC, k.term_id ASC, k.lang_target ASC`;
  }
}

function after(kind: LearnerListKind, sort: LearnerSort, c: LearnerCursor): SQL {
  const at = SOURCES[kind].at;
  switch (sort) {
    case 'newest':
      return sql`(${at}, k.term_id, k.lang_target) < (${c.key}, ${c.termId}, ${c.langTarget})`;
    case 'oldest':
      return sql`(${at}, k.term_id, k.lang_target) > (${c.key}, ${c.termId}, ${c.langTarget})`;
    case 'az':
      return sql`(t.normalized_text, k.term_id, k.lang_target) > (${c.key}, ${c.termId}, ${c.langTarget})`;
  }
}

export class D1LearnerTerms {
  constructor(private readonly db: Db) {}

  async list(
    kind: LearnerListKind,
    userId: string,
    filter: LearnerFilter,
    sort: LearnerSort,
    cursor: LearnerCursor | null,
    limit: number,
    langs: readonly string[],
  ): Promise<LearnerRow[]> {
    const src = SOURCES[kind];
    const conds = conditions(kind, userId, filter, langs);
    if (cursor) conds.push(after(kind, sort, cursor));
    const rows = await this.db.all<{
      term_id: string;
      text: string;
      normalized_text: string;
      lang: string;
      lang_target: string;
      at: number;
      round: number | null;
      card: string | null;
    }>(sql`
      SELECT k.term_id, t.text, t.normalized_text, t.lang, k.lang_target, ${src.at} AS at,
             ${src.round} AS round, c.card
      FROM ${src.table} AS k
      JOIN terms AS t ON t.id = k.term_id
      LEFT JOIN term_cards AS c ON c.term_id = k.term_id AND c.lang_target = k.lang_target
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY ${order(kind, sort)}
      LIMIT ${limit}`);
    return rows.map((r) => ({
      termId: r.term_id,
      text: r.text,
      normalizedText: r.normalized_text,
      lang: r.lang,
      langTarget: r.lang_target,
      at: r.at,
      knownInRound: r.round,
      card: r.card ? (JSON.parse(r.card) as ReadyCard) : null,
    }));
  }

  async count(
    kind: LearnerListKind,
    userId: string,
    filter: LearnerFilter,
    langs: readonly string[],
  ): Promise<number> {
    const row = await this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM ${SOURCES[kind].table} AS k JOIN terms AS t ON t.id = k.term_id
      WHERE ${sql.join(conditions(kind, userId, filter, langs), sql` AND `)}`);
    return row?.n ?? 0;
  }

  topicsFor(termIds: readonly string[]): Promise<Map<string, TopicRef[]>> {
    return topicsForTerms(this.db, termIds);
  }

  // ── known terms ──

  /** Idempotent per term + direction: existing rows are kept (earliest `known_at`). */
  async insertKnown(
    userId: string,
    marks: readonly { termId: string; langTarget: string; round: number }[],
    now: number,
  ): Promise<number> {
    if (marks.length === 0) return 0;
    const res = await this.db.run(sql`
      INSERT INTO user_known_terms (user_id, term_id, lang_target, known_in_round, known_at)
      SELECT ${userId}, t.id, json_extract(m.value, '$.langTarget'), json_extract(m.value, '$.round'), ${now}
      FROM json_each(${JSON.stringify(marks)}) AS m
      JOIN terms AS t ON t.id = json_extract(m.value, '$.termId') AND t.deleted_at IS NULL
      WHERE true
      ON CONFLICT (user_id, term_id, lang_target) DO NOTHING`);
    return res.meta.changes;
  }

  async removeKnown(userId: string, termId: string, langTarget: string): Promise<number> {
    const res = await this.db.run(sql`
      DELETE FROM user_known_terms WHERE user_id = ${userId} AND term_id = ${termId} AND lang_target = ${langTarget}`);
    return res.meta.changes;
  }

  /** Removes the given rows (terms not in Trash only). */
  async removeKnownKeys(
    userId: string,
    keys: readonly { termId: string; langTarget: string }[],
  ): Promise<number> {
    const res = await this.db.run(sql`
      DELETE FROM user_known_terms
      WHERE user_id = ${userId} AND (term_id, lang_target) IN (
        SELECT t.id, json_extract(j.value, '$.langTarget') FROM json_each(${JSON.stringify(keys)}) AS j
        JOIN terms AS t ON t.id = json_extract(j.value, '$.termId') WHERE t.deleted_at IS NULL)`);
    return res.meta.changes;
  }

  async removeKnownByFilter(
    userId: string,
    filter: LearnerFilter,
    langs: readonly string[],
  ): Promise<number> {
    const res = await this.db.run(sql`
      DELETE FROM user_known_terms
      WHERE user_id = ${userId} AND (term_id, lang_target) IN (
        SELECT k.term_id, k.lang_target FROM user_known_terms AS k JOIN terms AS t ON t.id = k.term_id
        WHERE ${sql.join(conditions('known', userId, filter, langs), sql` AND `)})`);
    return res.meta.changes;
  }

  // ── saved cards ──

  async savedTotal(userId: string): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM user_saved_cards WHERE user_id = ${userId}`,
    );
    return row?.n ?? 0;
  }

  /** The user's own saved-cards limit, or null for the default setting. */
  async savedLimit(userId: string): Promise<number | null> {
    const row = await this.db.get<{ saved_cards_limit: number | null }>(
      sql`SELECT saved_cards_limit FROM "user" WHERE id = ${userId}`,
    );
    return row?.saved_cards_limit ?? null;
  }

  async insertSaved(
    userId: string,
    cards: readonly { termId: string; langTarget: string }[],
    now: number,
  ): Promise<number> {
    if (cards.length === 0) return 0;
    const res = await this.db.run(sql`
      INSERT INTO user_saved_cards (user_id, term_id, lang_target, saved_at)
      SELECT ${userId}, t.id, json_extract(m.value, '$.langTarget'), ${now}
      FROM json_each(${JSON.stringify(cards)}) AS m
      JOIN terms AS t ON t.id = json_extract(m.value, '$.termId') AND t.deleted_at IS NULL
      WHERE true
      ON CONFLICT (user_id, term_id, lang_target) DO NOTHING`);
    return res.meta.changes;
  }

  async removeSaved(
    userId: string,
    cards: readonly { termId: string; langTarget: string }[],
  ): Promise<number> {
    if (cards.length === 0) return 0;
    const res = await this.db.run(sql`
      DELETE FROM user_saved_cards
      WHERE user_id = ${userId} AND (term_id, lang_target) IN (
        SELECT json_extract(j.value, '$.termId'), json_extract(j.value, '$.langTarget')
        FROM json_each(${JSON.stringify(cards)}) AS j)`);
    return res.meta.changes;
  }

  /**
   * Which of the given cards the learner already saved. CROSS JOIN keeps the given list as the
   * outer loop (one key lookup per card); otherwise SQLite walks all the learner's saved rows and
   * re-reads the list for each one.
   */
  async savedKeys(
    userId: string,
    cards: readonly { termId: string; langTarget: string }[],
  ): Promise<Set<string>> {
    if (cards.length === 0) return new Set();
    const rows = await this.db.all<{ term_id: string; lang_target: string }>(sql`
      SELECT s.term_id, s.lang_target FROM json_each(${JSON.stringify(cards)}) AS j
      CROSS JOIN user_saved_cards AS s ON s.user_id = ${userId}
        AND s.term_id = json_extract(j.value, '$.termId') AND s.lang_target = json_extract(j.value, '$.langTarget')`);
    return new Set(rows.map((r) => `${r.term_id}:${r.lang_target}`));
  }
}
