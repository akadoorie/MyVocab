import { readStoredCard, type ReadyCard } from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { runBatch } from '../../db/batch';
import type { Db } from '../../db/client';

/**
 * Practice selection (PRD §11.3): random-key lookups, stored counts and ready cards. "All topics"
 * and the sample set jump through the ready cards' pick indexes, a topic through the practice
 * pool's primary key (D-296), so a practice reads about as many rows as it serves, whatever the
 * vocabulary size.
 */

export type PoolSelection = {
  langSource: string;
  langTarget: string;
  /** 0 = all topics. */
  topicId: number;
  /** 1 = the sample-set rows (guests). */
  sample: 0 | 1;
  /** A signed-in learner: their known cards in this direction are skipped (D-028). */
  userId: string | null;
};

export type PoolCounts = { all: number; sample: number; topics: Record<number, number> };

const MAX_KEY = 0x7fffffff;
/** Below this many candidates per card wanted, the pick reads them all instead of drawing. */
const READ_ALL_FACTOR = 4;

export class D1PracticePool {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
    private readonly random: () => number = Math.random,
  ) {}

  private notKnown(s: PoolSelection): SQL {
    return s.userId
      ? sql`AND NOT EXISTS (SELECT 1 FROM user_known_terms AS k
          WHERE k.user_id = ${s.userId} AND k.term_id = p.term_id AND k.lang_target = p.lang_target)`
      : sql``;
  }

  /**
   * The rows a selection deals from, as `p` (term_id, lang_target, rand_key): the ready cards for
   * "All topics" and the sample set (through ix_cards_pick / ix_cards_pick_sample), the pool for a
   * topic. Guests never choose a topic.
   */
  private source(s: PoolSelection): SQL {
    if (s.topicId !== 0) {
      return sql`practice_pool AS p
        WHERE p.lang_source = ${s.langSource} AND p.lang_target = ${s.langTarget}
          AND p.topic_id = ${s.topicId} AND p.sample = 0`;
    }
    return s.sample === 1
      ? sql`term_cards AS p INDEXED BY ix_cards_pick_sample
          WHERE p.lang_source = ${s.langSource} AND p.lang_target = ${s.langTarget}
            AND p.in_pool = 1 AND p.sample = 1`
      : sql`term_cards AS p INDEXED BY ix_cards_pick
          WHERE p.lang_source = ${s.langSource} AND p.lang_target = ${s.langTarget}
            AND p.in_pool = 1`;
  }

  private lookup(s: PoolSelection, from: number): SQL {
    return sql`
      SELECT p.term_id FROM ${this.source(s)} AND p.rand_key >= ${from}
        ${this.notKnown(s)}
      ORDER BY p.rand_key LIMIT 1`;
  }

  /**
   * Up to `n` distinct random terms: ~n+5 lookups in one batch, a wrap-around for draws above the
   * last key, more rounds for duplicates; when few remain, the rest are read directly.
   */
  async pick(s: PoolSelection, n: number, available: number): Promise<string[]> {
    const want = Math.min(n, available);
    if (want <= 0) return [];
    // Few candidates: read them all (at most 4× the amount, ids only). Up to there the random
    // lookups often came back short: with 110 new cards, 36% of practices of 50 got 42–49 (they
    // keep hitting the same terms), and the learner was told there were only that many.
    if (available <= want * READ_ALL_FACTOR) {
      const rows = await this.db.all<{ term_id: string }>(sql`
        SELECT p.term_id FROM ${this.source(s)} ${this.notKnown(s)}`);
      return shuffle(
        rows.map((r) => r.term_id),
        this.random,
      ).slice(0, want);
    }
    const found = new Set<string>();
    for (let round = 0; round < 4 && found.size < want; round++) {
      const draws = Array.from({ length: want - found.size + 5 }, () =>
        Math.floor(this.random() * MAX_KEY),
      );
      const results = await runBatch(
        this.d1,
        draws.map((r) => this.lookup(s, r)),
      );
      let missed = 0;
      for (const res of results) {
        const id = (res.results[0] as { term_id?: string } | undefined)?.term_id;
        if (id) found.add(id);
        else missed++;
      }
      if (missed > 0 && found.size < want) {
        // Draws above the last key wrap around to the start.
        const [wrap] = await runBatch(this.d1, [this.lookup(s, 0)]);
        const id = (wrap?.results[0] as { term_id?: string } | undefined)?.term_id;
        if (id) found.add(id);
      }
    }
    return shuffle([...found], this.random).slice(0, want);
  }

  /** The stored counts for one direction (PRD §11.2). */
  async counts(langSource: string, langTarget: string): Promise<PoolCounts> {
    const rows = await this.db.all<{ topic_id: number; sample: number; count: number }>(sql`
      SELECT topic_id, sample, count FROM practice_counts
      WHERE lang_source = ${langSource} AND lang_target = ${langTarget}`);
    return toCounts(rows.map((r) => ({ topicId: r.topic_id, sample: r.sample, n: r.count })));
  }

  /**
   * A learner's known cards in one direction, counted like the pool (read from their own rows).
   * CROSS JOIN fixes the order: SQLite would otherwise walk every pool row of the direction and look
   * each one up in the marks, so the cost would grow with the vocabulary instead of with the
   * learner's marks (found in the phase 7 rehearsal).
   */
  async knownCounts(userId: string, langSource: string, langTarget: string): Promise<PoolCounts> {
    const [topics, all] = await Promise.all([
      this.db.all<{ topic_id: number; n: number }>(sql`
        SELECT p.topic_id, COUNT(*) AS n
        FROM user_known_terms AS k
        CROSS JOIN practice_pool AS p ON p.term_id = k.term_id AND p.lang_target = k.lang_target
          AND p.lang_source = ${langSource} AND p.topic_id <> 0 AND p.sample = 0
        WHERE k.user_id = ${userId} AND k.lang_target = ${langTarget}
        GROUP BY p.topic_id`),
      // "All topics" and the sample set: one ready-card lookup per mark (D-296).
      this.db.get<{ n: number; sample: number | null }>(sql`
        SELECT COUNT(*) AS n, SUM(c.sample) AS sample
        FROM user_known_terms AS k
        CROSS JOIN term_cards AS c ON c.term_id = k.term_id AND c.lang_target = k.lang_target
          AND c.lang_source = ${langSource} AND c.in_pool = 1
        WHERE k.user_id = ${userId} AND k.lang_target = ${langTarget}`),
    ]);
    return toCounts([
      ...topics.map((r) => ({ topicId: r.topic_id, sample: 0, n: r.n })),
      { topicId: 0, sample: 0, n: all?.n ?? 0 },
      { topicId: 0, sample: 1, n: all?.sample ?? 0 },
    ]);
  }

  /** How many cards one selection can serve now. */
  async available(s: PoolSelection): Promise<number> {
    const counts = await this.counts(s.langSource, s.langTarget);
    const total =
      s.sample === 1
        ? counts.sample
        : s.topicId === 0
          ? counts.all
          : (counts.topics[s.topicId] ?? 0);
    if (!s.userId) return total;
    // Only this selection's known cards: one pool lookup per mark (the per-topic counts of
    // knownCounts read every topic row of each known term).
    const known = await this.db.get<{ n: number }>(
      s.topicId !== 0
        ? sql`
          SELECT COUNT(*) AS n FROM user_known_terms AS k
          CROSS JOIN practice_pool AS p ON p.term_id = k.term_id AND p.lang_source = ${s.langSource}
            AND p.lang_target = k.lang_target AND p.topic_id = ${s.topicId} AND p.sample = 0
          WHERE k.user_id = ${s.userId} AND k.lang_target = ${s.langTarget}`
        : sql`
          SELECT COUNT(*) AS n FROM user_known_terms AS k
          CROSS JOIN term_cards AS c ON c.term_id = k.term_id AND c.lang_target = k.lang_target
            AND c.lang_source = ${s.langSource} AND c.in_pool = 1 AND c.sample >= ${s.sample}
          WHERE k.user_id = ${s.userId} AND k.lang_target = ${s.langTarget}`,
    );
    return Math.max(0, total - (known?.n ?? 0));
  }

  /** A learner's saved cards in one direction that can be shown (a ready card exists). */
  async savedTermIds(userId: string, langSource: string, langTarget: string): Promise<string[]> {
    const rows = await this.db.all<{ term_id: string }>(sql`
      SELECT s.term_id FROM user_saved_cards AS s
      JOIN terms AS t ON t.id = s.term_id AND t.lang = ${langSource} AND t.deleted_at IS NULL
      JOIN term_cards AS c ON c.term_id = s.term_id AND c.lang_target = s.lang_target
      WHERE s.user_id = ${userId} AND s.lang_target = ${langTarget}`);
    return rows.map((r) => r.term_id);
  }

  async savedCount(userId: string, langSource: string, langTarget: string): Promise<number> {
    return (await this.savedTermIds(userId, langSource, langTarget)).length;
  }

  /** The ready cards of the given terms in one direction. */
  async cards(termIds: readonly string[], langTarget: string): Promise<Map<string, ReadyCard>> {
    const out = new Map<string, ReadyCard>();
    if (termIds.length === 0) return out;
    const rows = await this.db.all<{ term_id: string; card: string }>(sql`
      SELECT c.term_id, c.card FROM json_each(${JSON.stringify(termIds)}) AS j
      JOIN term_cards AS c ON c.term_id = j.value AND c.lang_target = ${langTarget}`);
    for (const r of rows) out.set(r.term_id, readStoredCard(r.card, r.term_id));
    return out;
  }

  /**
   * Which of the given cards (one direction) the learner saved: one key lookup per card (CROSS
   * JOIN keeps the list outside, as in savedKeys).
   */
  async savedAmong(
    userId: string,
    termIds: readonly string[],
    langTarget: string,
  ): Promise<Set<string>> {
    if (termIds.length === 0) return new Set();
    const rows = await this.db.all<{ term_id: string }>(sql`
      SELECT s.term_id FROM json_each(${JSON.stringify(termIds)}) AS j
      CROSS JOIN user_saved_cards AS s ON s.user_id = ${userId} AND s.term_id = j.value AND s.lang_target = ${langTarget}`);
    return new Set(rows.map((r) => r.term_id));
  }
}

function toCounts(rows: readonly { topicId: number; sample: number; n: number }[]): PoolCounts {
  const out: PoolCounts = { all: 0, sample: 0, topics: {} };
  for (const r of rows) {
    if (r.sample === 1) {
      if (r.topicId === 0) out.sample = r.n;
    } else if (r.topicId === 0) out.all = r.n;
    else out.topics[r.topicId] = r.n;
  }
  return out;
}

/** Fisher–Yates. */
export function shuffle<T>(items: T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}
