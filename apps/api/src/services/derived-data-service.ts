import {
  buildCard,
  isPlayable,
  lettersKey,
  normalize,
  searchWords,
  storedCard,
  unusedMeanings,
} from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { runBatch } from '../db/batch';
import type { Db } from '../db/client';
import type { D1TermGraph, TermNode } from '../repositories/d1/term-graph';
import type { LanguageRepository } from '../repositories/interfaces';

/** Terms rebuilt per D1 batch (keeps each JSON parameter and the batch small). */
export const DERIVED_CHUNK = 50;

const json = (value: unknown) => JSON.stringify(value);
const inList = (termIds: string) => sql`(SELECT value FROM json_each(${termIds}))`;

/** A random 31-bit key for a ready card or a practice-pool row (PRD §11.3). */
function randKey(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] as number) >>> 1;
}

/**
 * Removes every derived row of the given terms, keeping the stored counts equal to what a practice
 * can deal: "All topics" and the sample set from the ready cards, each topic from its pool rows
 * (D-296). Used in the change batch (so a changed or trashed term is never served stale) and at the
 * start of a rebuild (a full replace).
 */
export function removeDerived(termIds: readonly string[]): SQL[] {
  const ids = json(termIds);
  // What the terms take away from each count is worked out first, from their own rows (found by
  // term), and only those counts are updated, by key: checking every count against the terms
  // read about 1,800 rows a save. The pool holds only topic rows: "All topics" and the sample set
  // count the ready cards (D-296; migration 0027 deleted the pool rows from before).
  const sameKey = sql`practice_counts.lang_source = d.lang_source
    AND practice_counts.lang_target = d.lang_target AND practice_counts.topic_id = d.topic_id
    AND practice_counts.sample = d.sample`;
  return [
    sql`UPDATE practice_counts SET count = practice_counts.count - d.n
        FROM (SELECT p.lang_source, p.lang_target, p.topic_id, p.sample, COUNT(*) AS n
              FROM practice_pool AS p
              WHERE p.term_id IN ${inList(ids)}
              GROUP BY p.lang_source, p.lang_target, p.topic_id) AS d
        WHERE ${sameKey}`,
    // "All topics" counts every ready card in the pool, the sample set only the sample ones.
    sql`UPDATE practice_counts SET count = practice_counts.count - d.n
        FROM (SELECT c.lang_source, c.lang_target, 0 AS topic_id, s.sample, COUNT(*) AS n
              FROM term_cards AS c JOIN (SELECT 0 AS sample UNION ALL SELECT 1) AS s
                ON s.sample = 0 OR c.sample = 1
              WHERE c.term_id IN ${inList(ids)} AND c.in_pool = 1
              GROUP BY c.lang_source, c.lang_target, s.sample) AS d
        WHERE ${sameKey}`,
    sql`DELETE FROM practice_pool WHERE term_id IN ${inList(ids)}`,
    sql`DELETE FROM term_cards WHERE term_id IN ${inList(ids)}`,
    sql`DELETE FROM term_search_words WHERE term_id IN ${inList(ids)}`,
  ];
}

/**
 * The statements to add to a change batch (PRD §11.2): remove the derived rows of the affected
 * terms and mark them for the rebuild that follows the batch. Put them after the change itself.
 */
export function invalidateDerived(termIds: readonly string[], now: number): SQL[] {
  if (termIds.length === 0) return [];
  const ids = json(termIds);
  return [
    ...removeDerived(termIds),
    sql`INSERT INTO term_derived_pending (term_id, marked_at)
        SELECT value, ${now} FROM json_each(${ids}) WHERE value IN (SELECT id FROM terms)
        ON CONFLICT (term_id) DO UPDATE SET marked_at = excluded.marked_at`,
  ];
}

/**
 * Derived data (PRD §11.2): ready cards, the practice pool and its counts, search words, and each
 * term's meaning count and "Unused data" columns (D-301), rebuilt from the content tables.
 */
export class DerivedDataService {
  constructor(
    private readonly deps: {
      db: Db;
      d1: D1Database;
      graph: D1TermGraph;
      languages: LanguageRepository;
      now?: () => number;
      randKey?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Rebuilds the given terms (after a change batch), in chunks. */
  async refresh(termIds: readonly string[]): Promise<void> {
    const unique = [...new Set(termIds)];
    if (unique.length === 0) return;
    const [languages, other] = await Promise.all([
      this.deps.languages.listAll(),
      this.deps.db.get<{ id: number }>(sql`SELECT id FROM topics WHERE builtin = 1`),
    ]);
    const langs = languages.map((l) => l.code);
    for (let i = 0; i < unique.length; i += DERIVED_CHUNK) {
      await this.refreshChunk(unique.slice(i, i + DERIVED_CHUNK), langs, other?.id ?? null);
    }
  }

  /** Rebuilds the terms a change marked but whose rebuild didn't finish (hourly cron). */
  async refreshPending(limit = 500): Promise<number> {
    const rows = await this.deps.db.all<{ term_id: string }>(
      sql`SELECT term_id FROM term_derived_pending ORDER BY marked_at LIMIT ${limit}`,
    );
    await this.refresh(rows.map((r) => r.term_id));
    return rows.length;
  }

  /** Rebuilds every term (`pnpm db:rebuild-derived`, after the migration or a large import). */
  async rebuildAll(): Promise<number> {
    const rows = await this.deps.db.all<{ id: string }>(sql`SELECT id FROM terms ORDER BY id`);
    await this.deps.db.run(sql`DELETE FROM practice_counts`);
    await this.deps.db.run(sql`DELETE FROM practice_pool`);
    await this.refresh(rows.map((r) => r.id));
    return rows.length;
  }

  private async refreshChunk(
    termIds: string[],
    langs: readonly string[],
    otherTopicId: number | null,
  ): Promise<void> {
    const startedAt = this.now();
    const nodes = await this.deps.graph.load(termIds);
    const rows = this.rowsFor([...nodes.values()], langs, otherTopicId);
    const ids = json(termIds);
    const statements: SQL[] = [
      ...removeDerived(termIds),
      sql`INSERT INTO term_cards (term_id, lang_target, card, lang_source, in_pool, sample, rand_key)
          SELECT json_extract(value, '$.t'), json_extract(value, '$.l'), json_extract(value, '$.c'),
                 json_extract(value, '$.s'), json_extract(value, '$.p'), json_extract(value, '$.m'),
                 json_extract(value, '$.k')
          FROM json_each(${json(rows.cards)})`,
      sql`INSERT INTO practice_pool (lang_source, lang_target, topic_id, sample, rand_key, term_id)
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                 json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]')
          FROM json_each(${json(rows.pool)})`,
      sql`INSERT INTO practice_counts (lang_source, lang_target, topic_id, sample, count)
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
                 json_extract(value, '$[3]'), COUNT(*)
          FROM json_each(${json(rows.counted)}) WHERE true
          GROUP BY 1, 2, 3, 4
          ON CONFLICT (lang_source, lang_target, topic_id, sample)
          DO UPDATE SET count = count + excluded.count`,
      sql`INSERT OR IGNORE INTO term_search_words (lang, word, term_id)
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
          FROM json_each(${json(rows.words)})`,
      // The term's own derived columns: its meaning count, and whether it is on no card and how many
      // of its meanings show nowhere (D-301, the Dashboard's "Unused data").
      sql`UPDATE terms
          SET meaning_count = f.meaning_count, on_no_card = f.on_no_card,
              unused_meanings = f.unused_meanings
          FROM (SELECT json_extract(value, '$[0]') AS id, json_extract(value, '$[1]') AS meaning_count,
                       json_extract(value, '$[2]') AS on_no_card,
                       json_extract(value, '$[3]') AS unused_meanings
                FROM json_each(${json(rows.facts)})) AS f
          WHERE terms.id = f.id`,
      // The text's two keys, from the text (D-269: the migration marked every term to re-key it).
      sql`UPDATE terms
          SET normalized_text = (SELECT json_extract(value, '$[1]') FROM json_each(${json(rows.keys)})
                                 WHERE json_extract(value, '$[0]') = terms.id),
              letters_text = (SELECT json_extract(value, '$[2]') FROM json_each(${json(rows.keys)})
                              WHERE json_extract(value, '$[0]') = terms.id)
          WHERE id IN (SELECT json_extract(value, '$[0]') FROM json_each(${json(rows.keys)}))`,
      // A change marked after this rebuild started keeps its mark (it gets its own rebuild).
      sql`DELETE FROM term_derived_pending
          WHERE term_id IN ${inList(ids)} AND marked_at <= ${startedAt}`,
    ];
    await runBatch(this.deps.d1, statements);
  }

  /**
   * The derived rows of the given terms (terms in Trash get none). A term with no topic is dealt
   * under the built-in "Other" (`otherTopicId`, D-298). Exported for the tests.
   */
  rowsFor(
    nodes: readonly TermNode[],
    langs: readonly string[],
    otherTopicId: number | null = null,
  ) {
    const cards: { t: string; l: string; c: unknown; s: string; p: 0 | 1; m: 0 | 1; k: number }[] =
      [];
    const pool: [string, string, number, number, number, string][] = [];
    /** One entry per card a selection can deal: [lang_source, lang_target, topic_id, sample]. */
    const counted: [string, string, number, number][] = [];
    const words: [string, string, string][] = [];
    /** Per term: [id, meaning_count, on_no_card, unused_meanings]. */
    const facts: [string, number, 0 | 1, number][] = [];
    const keys: [string, string, string][] = [];
    const key = this.deps.randKey ?? randKey;
    for (const node of nodes) {
      const term = node.data;
      keys.push([term.id, normalize(term.text), lettersKey(term.text)]);
      const unused = unusedMeanings(term, langs);
      if (node.deleted) {
        facts.push([term.id, term.meanings.length, 1, unused]);
        continue;
      }
      const cardsBefore = cards.length;
      for (const target of langs) {
        if (!isPlayable(term, target)) continue;
        // Practised only as a card of its own, and only once approved (FR-A10b).
        const inPool = node.isCard && !node.awaitingApproval;
        const sample = inPool && node.inSampleSet;
        cards.push({
          t: term.id,
          l: target,
          c: storedCard(buildCard(term, target)),
          s: term.lang,
          p: inPool ? 1 : 0,
          m: sample ? 1 : 0,
          k: key(),
        });
        if (!inPool) continue;
        // "All topics" and the sample set are picked from the card itself; guests never choose a
        // topic, so the pool holds only the topics (D-296).
        counted.push([term.lang, target, 0, 0]);
        if (sample) counted.push([term.lang, target, 0, 1]);
        const topicIds =
          node.topicIds.length === 0 && otherTopicId !== null ? [otherTopicId] : node.topicIds;
        for (const topicId of topicIds) {
          pool.push([term.lang, target, topicId, 0, key(), term.id]);
          counted.push([term.lang, target, topicId, 0]);
        }
      }
      facts.push([term.id, term.meanings.length, cards.length === cardsBefore ? 1 : 0, unused]);
      for (const word of searchWords(term.text)) words.push([term.lang, word, term.id]);
    }
    return { cards, pool, counted, words, facts, keys };
  }
}
