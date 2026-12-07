import type { LearnerMetric } from '@myvocab/contracts';
import { KNOWN_MARKS_SUBJECT, LEARNER_PRACTICES_SUBJECT } from '../../services/usage-limit-service';

const DAY_MS = 86_400_000;

/** The statistics the database holds (the event ones come from Analytics Engine). */
export type LearnerCounts = Record<
  Exclude<LearnerMetric, 'signinFailures' | 'botcheckFailures'>,
  number
>;
export type LearnerDailyRow = { day: string; metric: LearnerMetric; value: number };
export type RankedTermRow = {
  list: 'most' | 'fewest';
  termId: string;
  text: string;
  lang: string;
  known: number;
  day: string;
};

const startOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (dayNumber: number) => new Date(dayNumber * DAY_MS).toISOString().slice(0, 10);

/** Every known mark per term, the terms in Trash left out (the two lists below share it). */
const KNOWN_PER_TERM = `SELECT term_id, count(*) AS n FROM user_known_terms GROUP BY term_id`;

/**
 * The Learners page's numbers (PRD §7.11, FR-A85–A88). Counts only: nothing about any one person
 * leaves these queries. The daily ones read one day or hour of `usage_counters` through its period
 * index; the known-term lists read every known mark, so they run once a day.
 */
export class D1LearnerStats {
  constructor(private readonly d1: D1Database) {}

  /** One UTC day's numbers, from the counters (kept 48 hours; learners' 31 days) and the accounts. */
  async dayCounts(day: string): Promise<LearnerCounts> {
    const d = `d:${day}`;
    const n = (sql: string, ...params: unknown[]) => this.d1.prepare(sql).bind(...params);
    const results = await this.d1.batch<{ n: number | null }>([
      // A learner whose reservation was all given back (no cards found) wasn't served: count > 0.
      n(
        `SELECT count(*) AS n FROM usage_counters WHERE period = ? AND subject LIKE 'user:%' AND count > 0`,
        d,
      ),
      n(
        `SELECT count(*) AS n FROM user WHERE created_at >= ? AND created_at < ?`,
        startOf(day),
        startOf(day) + DAY_MS,
      ),
      n(
        `SELECT sum(count) AS n FROM usage_counters WHERE period = ? AND subject = ?`,
        d,
        LEARNER_PRACTICES_SUBJECT,
      ),
      n(`SELECT sum(count) AS n FROM usage_counters WHERE period = ? AND subject LIKE 'user:%'`, d),
      // Guests' practices: their daily counters (D-191).
      n(`SELECT sum(count) AS n FROM usage_counters WHERE period = ? AND subject LIKE 'ip:%'`, d),
      n(
        `SELECT sum(count) AS n FROM usage_counters WHERE period = ? AND subject = ?`,
        d,
        KNOWN_MARKS_SUBJECT,
      ),
    ]);
    const v = results.map((r) => r.results[0]?.n ?? 0);
    return {
      active: v[0]!,
      signups: v[1]!,
      practices: v[2]!,
      cards: Math.max(0, v[3]!),
      guestPractices: v[4]!,
      known: v[5]!,
    };
  }

  /** Distinct learners served cards from `since` to `until` (inclusive). */
  async activeBetween(since: string, until: string): Promise<number> {
    const row = await this.d1
      .prepare(
        `SELECT count(DISTINCT subject) AS n FROM usage_counters
         WHERE period >= ? AND period <= ? AND subject LIKE 'user:%' AND count > 0`,
      )
      .bind(`d:${since}`, `d:${until}`)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async registered(): Promise<number> {
    return (await this.d1.prepare(`SELECT count(*) AS n FROM user`).first<{ n: number }>())?.n ?? 0;
  }

  /** The first run: known marks and sign-ups per day from `since` on, from what the tables still hold. */
  async history(since: string): Promise<LearnerDailyRow[]> {
    const from = startOf(since);
    const [known, signups] = await this.d1.batch<{ d: number; n: number }>([
      this.d1
        .prepare(
          `SELECT known_at / ${DAY_MS} AS d, count(*) AS n FROM user_known_terms WHERE known_at >= ? GROUP BY d`,
        )
        .bind(from),
      this.d1
        .prepare(
          `SELECT created_at / ${DAY_MS} AS d, count(*) AS n FROM user WHERE created_at >= ? GROUP BY d`,
        )
        .bind(from),
    ]);
    return [
      ...known!.results.map((r) => ({ day: dayOf(r.d), metric: 'known' as const, value: r.n })),
      ...signups!.results.map((r) => ({ day: dayOf(r.d), metric: 'signups' as const, value: r.n })),
    ];
  }

  /**
   * Stores the given numbers. A day's number never goes down: a later account deletion or a
   * counter given back doesn't undo what happened that day.
   */
  async upsert(rows: readonly LearnerDailyRow[], now: number): Promise<number> {
    if (rows.length === 0) return 0;
    const stmt = this.d1.prepare(
      `INSERT INTO learner_daily (day, metric, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (day, metric) DO UPDATE
         SET value = max(learner_daily.value, excluded.value), updated_at = excluded.updated_at`,
    );
    await this.d1.batch(rows.map((r) => stmt.bind(r.day, r.metric, r.value, now)));
    return rows.length;
  }

  async since(since: string): Promise<LearnerDailyRow[]> {
    const { results } = await this.d1
      .prepare(`SELECT day, metric, value FROM learner_daily WHERE day >= ?`)
      .bind(since)
      .all<LearnerDailyRow>();
    return results;
  }

  async hasHistory(): Promise<boolean> {
    return (await this.d1.prepare(`SELECT 1 AS x FROM learner_daily LIMIT 1`).first()) !== null;
  }

  /** The UTC day the lists were last counted, or null. */
  async rankedOn(): Promise<string | null> {
    const row = await this.d1
      .prepare(`SELECT day FROM known_term_ranks LIMIT 1`)
      .first<{ day: string }>();
    return row?.day ?? null;
  }

  /**
   * Counts the two lists again (FR-A87): the 10 terms known by the most learners, and the 10 cards
   * created before `cardsBefore` known by the fewest (a newer card hasn't had time to be practised).
   */
  async rank(day: string, cardsBefore: number): Promise<void> {
    await this.d1.batch([
      this.d1.prepare(`DELETE FROM known_term_ranks`),
      this.d1
        .prepare(
          `INSERT INTO known_term_ranks (list, rank, term_id, known, day)
           SELECT 'most', row_number() OVER (ORDER BY n DESC, created_at, id), id, n, ?
           FROM (SELECT t.id, t.created_at, g.n FROM (${KNOWN_PER_TERM}) AS g
                 JOIN terms AS t ON t.id = g.term_id AND t.deleted_at IS NULL
                 ORDER BY g.n DESC, t.created_at, t.id LIMIT 10)`,
        )
        .bind(day),
      this.d1
        .prepare(
          `INSERT INTO known_term_ranks (list, rank, term_id, known, day)
           SELECT 'fewest', row_number() OVER (ORDER BY n, created_at, id), id, n, ?
           FROM (SELECT t.id, t.created_at, coalesce(g.n, 0) AS n FROM terms AS t
                 LEFT JOIN (${KNOWN_PER_TERM}) AS g ON g.term_id = t.id
                 WHERE t.deleted_at IS NULL AND t.is_card = 1 AND t.awaiting_approval = 0
                   AND t.created_at < ? AND EXISTS (SELECT 1 FROM term_cards AS c WHERE c.term_id = t.id)
                 ORDER BY n, t.created_at, t.id LIMIT 10)`,
        )
        .bind(day, cardsBefore),
    ]);
  }

  /** The two lists, in rank order; a term moved to Trash since is left out. */
  async ranks(): Promise<RankedTermRow[]> {
    const { results } = await this.d1
      .prepare(
        `SELECT r.list, r.term_id AS termId, t.text, t.lang, r.known, r.day
         FROM known_term_ranks AS r JOIN terms AS t ON t.id = r.term_id AND t.deleted_at IS NULL
         ORDER BY r.list, r.rank`,
      )
      .all<RankedTermRow>();
    return results;
  }
}
