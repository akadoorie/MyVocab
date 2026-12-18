import { lettersKey, normalize, searchWords } from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import type { TopicRef } from '../interfaces';

/**
 * Terms and meanings for the admin (PRD §7.2, §11). Reads return plain rows; writes are SQL builders
 * the term service puts into one D1 batch with the audit entry and the derived-data invalidation.
 */

export type TermRecord = {
  id: string;
  lang: string;
  text: string;
  normalizedText: string;
  isCard: boolean;
  awaitingApproval: boolean;
  inSampleSet: boolean;
  literal: Record<string, string[]>;
  literalSameAsTranslation: string[];
  meaningCount: number;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  deletedBy: string | null;
  topicIds: number[];
  topicSlugs: string[];
};

export type MeaningMember = {
  termId: string;
  lang: string;
  text: string;
  isCard: boolean;
  awaitingApproval: boolean;
  /** That term's own in this meaning: taking it off the meaning deletes them. */
  hints: string[];
  otherSynonyms: string[];
};

/** A term's own lists in one meaning. */
export type LinkLists = { hints: string[]; otherSynonyms: string[] };

/** A meaning of the Resolve page's group (D-288), as stored. */
/** A meaning on the Meanings list (D-289). */
export type ListedMeaningRow = {
  meaningId: string;
  updatedAt: number;
  glosses: Record<string, string>;
  terms: {
    termId: string;
    lang: string;
    text: string;
    isCard: boolean;
    awaitingApproval: boolean;
  }[];
};

export type GroupMeaningRow = {
  meaningId: string;
  version: number;
  glosses: Record<string, string>;
  /** Its live terms, in order per language. */
  links: (LinkLists & {
    termId: string;
    lang: string;
    positionInTerm: number;
    positionInMeaning: number;
  })[];
};

export type TermMeaningRow = {
  meaningId: string;
  version: number;
  positionInTerm: number;
  glosses: Record<string, string>;
  /** The other terms on the meaning (not in Trash), in order per language. */
  terms: MeaningMember[];
  hints: string[];
  otherSynonyms: string[];
};

export type TermListFilter = {
  q?: string | undefined;
  lang?: string | undefined;
  topicId?: number | undefined;
  isCard?: boolean | undefined;
  awaitingApproval?: boolean | undefined;
  inSampleSet?: boolean | undefined;
  multipleMeanings?: boolean | undefined;
  gap?: string | undefined;
  sort: 'updated' | 'created' | 'text' | 'saved';
};

export type TermListCursor = { k: number | string; id: string };

export type TermListRow = {
  id: string;
  text: string;
  lang: string;
  isCard: boolean;
  awaitingApproval: boolean;
  inSampleSet: boolean;
  meaningCount: number;
  updatedAt: number;
  translationCounts: Record<string, number>;
  glossLangs: string[];
  hintCount: number;
  savedCount: number;
  topics: TopicRef[];
  sortKey: number | string;
};

export type TrashRow = {
  id: string;
  text: string;
  lang: string;
  deletedAt: number;
  deletedBy: { id: string; name: string } | null;
};

type TermDbRow = {
  id: string;
  lang: string;
  text: string;
  normalized_text: string;
  is_card: number;
  awaiting_approval: number;
  in_sample_set: number;
  literal: string;
  literal_same_as_translation: string;
  meaning_count: number;
  version: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  deleted_by: string | null;
  topic_ids: string;
  topic_slugs: string;
};

const TERM_COLUMNS = sql`
  t.id, t.lang, t.text, t.normalized_text, t.is_card, t.awaiting_approval, t.in_sample_set,
  t.literal, t.literal_same_as_translation, t.meaning_count, t.version, t.created_at, t.updated_at,
  t.deleted_at, t.deleted_by,
  (SELECT json_group_array(tt.topic_id) FROM term_topics tt WHERE tt.term_id = t.id) AS topic_ids,
  (SELECT json_group_array(c.slug) FROM term_topics tt JOIN topics c ON c.id = tt.topic_id
    WHERE tt.term_id = t.id) AS topic_slugs`;

function toRecord(r: TermDbRow): TermRecord {
  return {
    id: r.id,
    lang: r.lang,
    text: r.text,
    normalizedText: r.normalized_text,
    isCard: r.is_card === 1,
    awaitingApproval: r.awaiting_approval === 1,
    inSampleSet: r.in_sample_set === 1,
    literal: JSON.parse(r.literal) as Record<string, string[]>,
    literalSameAsTranslation: JSON.parse(r.literal_same_as_translation) as string[],
    meaningCount: r.meaning_count,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at,
    deletedBy: r.deleted_by,
    topicIds: (JSON.parse(r.topic_ids) as number[]).sort((a, b) => a - b),
    topicSlugs: (JSON.parse(r.topic_slugs) as string[]).sort(),
  };
}

const ids = (list: readonly string[]) => JSON.stringify(list);
const MAX_CHAR = String.fromCodePoint(0x10ffff);
/** A whole ID (a term's or a meaning's), as the Terms search takes it when pasted. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Topic chips for a page of terms (one query). */
export async function topicsForTerms(
  db: Db,
  termIds: readonly string[],
): Promise<Map<string, TopicRef[]>> {
  const result = new Map<string, TopicRef[]>();
  if (termIds.length === 0) return result;
  const rows = await db.all<{
    term_id: string;
    id: number;
    name: string;
    name_he: string | null;
  }>(sql`
    SELECT tt.term_id, c.id, c.name, c.name_he
    FROM json_each(${ids(termIds)}) AS j
    JOIN term_topics AS tt ON tt.term_id = j.value
    JOIN topics AS c ON c.id = tt.topic_id
    ORDER BY c.sort_order, c.name`);
  for (const r of rows) {
    const list = result.get(r.term_id) ?? [];
    list.push({ id: r.id, name: r.name, nameHe: r.name_he });
    result.set(r.term_id, list);
  }
  return result;
}

/**
 * Prefix search on the words of the term text (`term_search_words`, PRD §11.2): every query word
 * must start a word of the term. Null when the query has no words.
 */
export function termSearchCondition(q: string, langs: readonly string[]): SQL {
  const words = searchWords(q);
  // Only punctuation or symbols: nothing can match (wildcards are never wildcards).
  if (words.length === 0 || langs.length === 0) return sql`0`;
  return sql.join(
    words.map(
      (w) => sql`t.id IN (SELECT sw.term_id FROM term_search_words AS sw
        WHERE sw.lang IN (SELECT value FROM json_each(${JSON.stringify(langs)}))
          AND sw.word >= ${w} AND sw.word < ${w + MAX_CHAR})`,
    ),
    sql` AND `,
  );
}

const SAVED_COUNT = sql`(SELECT COUNT(DISTINCT s.user_id) FROM user_saved_cards s WHERE s.term_id = t.id)`;

const SORTS: Record<TermListFilter['sort'], { key: SQL; dir: 'ASC' | 'DESC' }> = {
  updated: { key: sql`t.updated_at`, dir: 'DESC' },
  created: { key: sql`t.created_at`, dir: 'DESC' },
  text: { key: sql`t.letters_text`, dir: 'ASC' },
  saved: { key: SAVED_COUNT, dir: 'DESC' },
};

export class D1TermRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  /** Runs a change batch. */
  run(statements: SQL[]) {
    return runBatch(this.d1, statements);
  }

  /** Any term, including one in Trash. */
  async get(id: string): Promise<TermRecord | null> {
    const row = await this.db.get<TermDbRow>(
      sql`SELECT ${TERM_COLUMNS} FROM terms AS t WHERE t.id = ${id}`,
    );
    return row ? toRecord(row) : null;
  }

  /**
   * The terms outside Trash with the letters of this text, whatever their vowels (D-269), other
   * than `excludeId`.
   */
  async sameLetters(
    lang: string,
    text: string,
    excludeId?: string,
  ): Promise<{ id: string; text: string }[]> {
    return this.db.all<{ id: string; text: string }>(sql`
      SELECT id, text FROM terms
      WHERE lang = ${lang} AND letters_text = ${lettersKey(text)} AND deleted_at IS NULL
        ${excludeId === undefined ? sql`` : sql`AND id <> ${excludeId}`}
      ORDER BY created_at, id`);
  }

  /**
   * A term outside Trash with this identity (other than `excludeId`). Compared on the texts, so a
   * term whose stored key isn't re-keyed yet (D-269 migration) is still found.
   */
  async findDuplicate(lang: string, text: string, excludeId?: string): Promise<string | null> {
    const key = normalize(text);
    const rows = await this.sameLetters(lang, text, excludeId);
    return rows.find((r) => normalize(r.text) === key)?.id ?? null;
  }

  /** Terms outside Trash with the letters of these texts (D-269), whatever their vowels. */
  async findByLetters(keys: readonly { lang: string; text: string }[]): Promise<TermRecord[]> {
    if (keys.length === 0) return [];
    const pairs = [...new Set(keys.map((k) => JSON.stringify([k.lang, lettersKey(k.text)])))];
    return (
      await this.db.all<TermDbRow>(sql`
        SELECT ${TERM_COLUMNS}
        FROM json_each(${`[${pairs.join(',')}]`}) AS j
        JOIN terms AS t ON t.lang = json_extract(j.value, '$[0]')
          AND t.letters_text = json_extract(j.value, '$[1]') AND t.deleted_at IS NULL`)
    ).map(toRecord);
  }

  /** A term's meanings, in its order, with the other terms on each (not in Trash). */
  async meaningsOf(termId: string): Promise<TermMeaningRow[]> {
    const links = await this.db.all<{
      meaning_id: string;
      version: number;
      position_in_term: number;
      hints: string;
      other_synonyms: string;
    }>(sql`
      SELECT tm.meaning_id, m.version, tm.position_in_term, tm.hints, tm.other_synonyms
      FROM term_meanings AS tm JOIN meanings AS m ON m.id = tm.meaning_id
      WHERE tm.term_id = ${termId} ORDER BY tm.position_in_term`);
    if (links.length === 0) return [];
    const meaningIds = ids(links.map((l) => l.meaning_id));
    const [glosses, members] = await Promise.all([
      this.db.all<{ meaning_id: string; lang: string; text: string }>(sql`
        SELECT e.meaning_id, e.lang, e.text FROM json_each(${meaningIds}) AS j
        JOIN meaning_glosses AS e ON e.meaning_id = j.value`),
      this.db.all<{
        meaning_id: string;
        id: string;
        lang: string;
        text: string;
        is_card: number;
        awaiting_approval: number;
        hints: string;
        other_synonyms: string;
      }>(sql`
        SELECT tm.meaning_id, t.id, t.lang, t.text, t.is_card, t.awaiting_approval, tm.hints,
          tm.other_synonyms
        FROM json_each(${meaningIds}) AS j
        JOIN term_meanings AS tm ON tm.meaning_id = j.value AND tm.term_id <> ${termId}
        JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL
        ORDER BY tm.meaning_id, t.lang, tm.position_in_meaning, t.id`),
    ]);
    return links.map((l) => ({
      meaningId: l.meaning_id,
      version: l.version,
      positionInTerm: l.position_in_term,
      glosses: Object.fromEntries(
        glosses.filter((e) => e.meaning_id === l.meaning_id).map((e) => [e.lang, e.text]),
      ),
      terms: members
        .filter((m) => m.meaning_id === l.meaning_id)
        .map((m) => ({
          termId: m.id,
          lang: m.lang,
          text: m.text,
          isCard: m.is_card === 1,
          awaitingApproval: m.awaiting_approval === 1,
          hints: JSON.parse(m.hints) as string[],
          otherSynonyms: JSON.parse(m.other_synonyms) as string[],
        })),
      hints: JSON.parse(l.hints) as string[],
      otherSynonyms: JSON.parse(l.other_synonyms) as string[],
    }));
  }

  async meaning(id: string): Promise<{ id: string; version: number } | null> {
    return (
      (await this.db.get<{ id: string; version: number }>(
        sql`SELECT id, version FROM meanings WHERE id = ${id}`,
      )) ?? null
    );
  }

  /** The terms on each of these meanings (not in Trash). */
  async membersOf(
    meaningIds: readonly string[],
  ): Promise<Map<string, { termId: string; lang: string; text: string }[]>> {
    const out = new Map<string, { termId: string; lang: string; text: string }[]>();
    if (meaningIds.length === 0) return out;
    const rows = await this.db.all<{ meaning_id: string; id: string; lang: string; text: string }>(
      sql`
        SELECT tm.meaning_id, t.id, t.lang, t.text
        FROM json_each(${ids(meaningIds)}) AS j
        JOIN term_meanings AS tm ON tm.meaning_id = j.value
        JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL
        ORDER BY tm.meaning_id, t.lang, tm.position_in_meaning, t.id`,
    );
    for (const r of rows) {
      const list = out.get(r.meaning_id) ?? [];
      list.push({ termId: r.id, lang: r.lang, text: r.text });
      out.set(r.meaning_id, list);
    }
    return out;
  }

  /** The terms' language, text, version and whether they are in Trash; a missing one is left out. */
  async heads(
    termIds: readonly string[],
  ): Promise<Map<string, { lang: string; text: string; version: number; deleted: boolean }>> {
    if (termIds.length === 0) return new Map();
    const rows = await this.db.all<{
      id: string;
      lang: string;
      text: string;
      version: number;
      deleted_at: number | null;
    }>(sql`
      SELECT t.id, t.lang, t.text, t.version, t.deleted_at FROM json_each(${ids(termIds)}) AS j
      JOIN terms AS t ON t.id = j.value`);
    return new Map(
      rows.map((r) => [
        r.id,
        { lang: r.lang, text: r.text, version: r.version, deleted: r.deleted_at !== null },
      ]),
    );
  }

  /** Each term's meanings, in its order (terms in Trash included: the caller picks). */
  async meaningIdsOfTerms(termIds: readonly string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (termIds.length === 0) return out;
    const rows = await this.db.all<{ term_id: string; meaning_id: string }>(sql`
      SELECT tm.term_id, tm.meaning_id FROM json_each(${ids(termIds)}) AS j
      JOIN term_meanings AS tm ON tm.term_id = j.value
      ORDER BY tm.term_id, tm.position_in_term`);
    for (const r of rows) out.set(r.term_id, [...(out.get(r.term_id) ?? []), r.meaning_id]);
    return out;
  }

  /**
   * Meanings with their version, glosses and live terms (in order per language, each with its
   * lists there), in the order asked; a meaning that doesn't exist is left out.
   */
  /** Every meaning, with its glosses and live terms (each language's in order): the Meanings list. */
  async allMeanings(): Promise<ListedMeaningRow[]> {
    const [meanings, glosses, links] = await Promise.all([
      this.db.all<{ id: string; updated_at: number }>(sql`SELECT id, updated_at FROM meanings`),
      this.db.all<{ meaning_id: string; lang: string; text: string }>(
        sql`SELECT meaning_id, lang, text FROM meaning_glosses`,
      ),
      this.db.all<{
        meaning_id: string;
        term_id: string;
        lang: string;
        text: string;
        is_card: number;
        awaiting_approval: number;
      }>(sql`
        SELECT tm.meaning_id, t.id AS term_id, t.lang, t.text, t.is_card, t.awaiting_approval
        FROM term_meanings AS tm
        JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL
        ORDER BY tm.meaning_id, t.lang, tm.position_in_meaning, t.id`),
    ]);
    const byMeaning = new Map(
      meanings.map((m) => [
        m.id,
        { meaningId: m.id, updatedAt: m.updated_at, glosses: {}, terms: [] } as ListedMeaningRow,
      ]),
    );
    for (const g of glosses) {
      const m = byMeaning.get(g.meaning_id);
      if (m) m.glosses[g.lang] = g.text;
    }
    for (const l of links)
      byMeaning.get(l.meaning_id)?.terms.push({
        termId: l.term_id,
        lang: l.lang,
        text: l.text,
        isCard: l.is_card === 1,
        awaitingApproval: l.awaiting_approval === 1,
      });
    return [...byMeaning.values()];
  }

  /** Every meaning's glosses, by meaning (for the common gloss words, D-290). */
  async allGlosses(): Promise<Record<string, string>[]> {
    const rows = await this.db.all<{ meaning_id: string; lang: string; text: string }>(
      sql`SELECT meaning_id, lang, text FROM meaning_glosses`,
    );
    const out = new Map<string, Record<string, string>>();
    for (const r of rows)
      out.set(r.meaning_id, { ...(out.get(r.meaning_id) ?? {}), [r.lang]: r.text });
    return [...out.values()];
  }

  async meaningsById(meaningIds: readonly string[]): Promise<GroupMeaningRow[]> {
    if (meaningIds.length === 0) return [];
    const [meanings, glosses, links] = await Promise.all([
      this.db.all<{ id: string; version: number }>(sql`
        SELECT m.id, m.version FROM json_each(${ids(meaningIds)}) AS j
        JOIN meanings AS m ON m.id = j.value`),
      this.db.all<{ meaning_id: string; lang: string; text: string }>(sql`
        SELECT e.meaning_id, e.lang, e.text FROM json_each(${ids(meaningIds)}) AS j
        JOIN meaning_glosses AS e ON e.meaning_id = j.value`),
      this.db.all<{
        meaning_id: string;
        term_id: string;
        lang: string;
        position_in_term: number;
        position_in_meaning: number;
        hints: string;
        other_synonyms: string;
      }>(sql`
        SELECT tm.meaning_id, tm.term_id, t.lang, tm.position_in_term, tm.position_in_meaning,
          tm.hints, tm.other_synonyms
        FROM json_each(${ids(meaningIds)}) AS j
        JOIN term_meanings AS tm ON tm.meaning_id = j.value
        JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL
        ORDER BY tm.meaning_id, t.lang, tm.position_in_meaning, t.id`),
    ]);
    const version = new Map(meanings.map((m) => [m.id, m.version]));
    return meaningIds.flatMap((id) => {
      const v = version.get(id);
      if (v === undefined) return [];
      return [
        {
          meaningId: id,
          version: v,
          glosses: Object.fromEntries(
            glosses.filter((e) => e.meaning_id === id).map((e) => [e.lang, e.text]),
          ),
          links: links
            .filter((l) => l.meaning_id === id)
            .map((l) => ({
              termId: l.term_id,
              lang: l.lang,
              positionInTerm: l.position_in_term,
              positionInMeaning: l.position_in_meaning,
              hints: JSON.parse(l.hints) as string[],
              otherSynonyms: JSON.parse(l.other_synonyms) as string[],
            })),
        },
      ];
    });
  }

  /** The term's own lists in the meaning, or null when it isn't on it. */
  async linkLists(termId: string, meaningId: string): Promise<LinkLists | null> {
    const row = await this.db.get<{ hints: string; other_synonyms: string }>(
      sql`SELECT hints, other_synonyms FROM term_meanings WHERE term_id = ${termId} AND meaning_id = ${meaningId}`,
    );
    return row
      ? {
          hints: JSON.parse(row.hints) as string[],
          otherSynonyms: JSON.parse(row.other_synonyms) as string[],
        }
      : null;
  }

  /** A meaning's glosses by language. */
  async glossesOf(meaningId: string): Promise<Record<string, string>> {
    const rows = await this.db.all<{ lang: string; text: string }>(
      sql`SELECT lang, text FROM meaning_glosses WHERE meaning_id = ${meaningId}`,
    );
    return Object.fromEntries(rows.map((r) => [r.lang, r.text]));
  }

  async isLinked(termId: string, meaningId: string): Promise<boolean> {
    const row = await this.db.get<{ ok: number }>(
      sql`SELECT 1 AS ok FROM term_meanings WHERE term_id = ${termId} AND meaning_id = ${meaningId}`,
    );
    return row !== undefined;
  }

  /** The meaning ids of a term, in its order. */
  async meaningIdsOf(termId: string): Promise<string[]> {
    const rows = await this.db.all<{ meaning_id: string }>(
      sql`SELECT meaning_id FROM term_meanings WHERE term_id = ${termId} ORDER BY position_in_term`,
    );
    return rows.map((r) => r.meaning_id);
  }

  /** One language's terms on a meaning (any, Trash included), in their order. */
  async meaningTermsIn(meaningId: string, lang: string): Promise<string[]> {
    const rows = await this.db.all<{ term_id: string }>(sql`
      SELECT tm.term_id FROM term_meanings AS tm JOIN terms AS t ON t.id = tm.term_id
      WHERE tm.meaning_id = ${meaningId} AND t.lang = ${lang}
      ORDER BY tm.position_in_meaning, tm.term_id`);
    return rows.map((r) => r.term_id);
  }

  async savedCount(termId: string): Promise<number> {
    const row = await this.db.get<{ n: number }>(
      sql`SELECT COUNT(DISTINCT user_id) AS n FROM user_saved_cards WHERE term_id = ${termId}`,
    );
    return row?.n ?? 0;
  }

  /** Which of the given terms are in a topic, and which are in its excluded partner. */
  async topicMembership(termIds: readonly string[], topicId: number, partnerId: number | null) {
    const rows = await this.db.all<{ term_id: string; topic_id: number }>(sql`
      SELECT tt.term_id, tt.topic_id FROM json_each(${ids(termIds)}) AS j
      JOIN term_topics AS tt ON tt.term_id = j.value
      WHERE tt.topic_id IN (${topicId}, ${partnerId ?? topicId})`);
    return {
      inTopic: new Set(rows.filter((r) => r.topic_id === topicId).map((r) => r.term_id)),
      inPartner: new Set(rows.filter((r) => r.topic_id === partnerId).map((r) => r.term_id)),
    };
  }

  /** Live terms among the given ids. */
  async liveIds(termIds: readonly string[]): Promise<Set<string>> {
    const rows = await this.db.all<{ id: string }>(sql`
      SELECT t.id FROM json_each(${ids(termIds)}) AS j JOIN terms AS t ON t.id = j.value
      WHERE t.deleted_at IS NULL`);
    return new Set(rows.map((r) => r.id));
  }

  /** Awaiting terms on the given term's meanings (for Approve). */
  async awaitingLinkedTo(termId: string): Promise<string[]> {
    const rows = await this.db.all<{ id: string }>(sql`
      SELECT DISTINCT t.id FROM term_meanings AS mine
      JOIN term_meanings AS other ON other.meaning_id = mine.meaning_id
      JOIN terms AS t ON t.id = other.term_id
      WHERE mine.term_id = ${termId} AND t.awaiting_approval = 1 AND t.deleted_at IS NULL`);
    return rows.map((r) => r.id);
  }

  /** The admin Terms list (FR-A10): cursor paging; the total on the first page only. */
  async list(
    filter: TermListFilter,
    cursor: TermListCursor | null,
    limit: number,
    allLangs: readonly string[],
  ): Promise<{ rows: TermListRow[]; total: number | null }> {
    const conds: SQL[] = [sql`t.deleted_at IS NULL`];
    const id = filter.q && UUID.test(filter.q) ? filter.q.toLowerCase() : null;
    if (id) {
      // A pasted ID: that term, or the terms that use that meaning; the other filters don't apply.
      conds.push(
        sql`(t.id = ${id} OR t.id IN (SELECT tm.term_id FROM term_meanings tm WHERE tm.meaning_id = ${id}))`,
      );
    } else if (filter.q) {
      const search = termSearchCondition(filter.q, filter.lang ? [filter.lang] : allLangs);
      if (search) conds.push(search);
    }
    const filters: SQL[] = [];
    if (filter.lang) filters.push(sql`t.lang = ${filter.lang}`);
    if (filter.topicId !== undefined) {
      filters.push(
        sql`EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id AND tt.topic_id = ${filter.topicId})`,
      );
    }
    if (filter.isCard !== undefined) filters.push(sql`t.is_card = ${filter.isCard ? 1 : 0}`);
    if (filter.awaitingApproval !== undefined) {
      filters.push(sql`t.awaiting_approval = ${filter.awaitingApproval ? 1 : 0}`);
    }
    if (filter.inSampleSet !== undefined)
      filters.push(sql`t.in_sample_set = ${filter.inSampleSet ? 1 : 0}`);
    if (filter.multipleMeanings !== undefined) {
      filters.push(filter.multipleMeanings ? sql`t.meaning_count > 1` : sql`t.meaning_count <= 1`);
    }
    if (filter.gap) {
      const [kind, lang = ''] = filter.gap.split(':');
      filters.push(
        // No meanings: from the term's own count, not the stored gaps (it has no language).
        // Not playable: no ready card in that language, not stored as a gap (D-296).
        kind === 'no_meanings'
          ? sql`t.meaning_count = 0`
          : kind === 'not_playable'
            ? sql`t.deleted_at IS NULL
                AND NOT EXISTS (SELECT 1 FROM term_cards c WHERE c.term_id = t.id AND c.lang_target = ${lang})`
            : sql`t.id IN (SELECT g.term_id FROM term_gaps g WHERE g.kind = ${kind} AND g.lang = ${lang})`,
      );
    }
    const where = sql.join(id ? conds : [...conds, ...filters], sql` AND `);
    const sort = SORTS[filter.sort];
    const after = cursor
      ? sort.dir === 'DESC'
        ? sql`AND (${sort.key} < ${cursor.k} OR (${sort.key} = ${cursor.k} AND t.id < ${cursor.id}))`
        : sql`AND (${sort.key} > ${cursor.k} OR (${sort.key} = ${cursor.k} AND t.id > ${cursor.id}))`
      : sql``;
    const order =
      sort.dir === 'DESC' ? sql`${sort.key} DESC, t.id DESC` : sql`${sort.key} ASC, t.id ASC`;
    const [rows, total] = await Promise.all([
      this.db.all<{
        id: string;
        text: string;
        lang: string;
        is_card: number;
        awaiting_approval: number;
        in_sample_set: number;
        meaning_count: number;
        updated_at: number;
        sort_key: number | string;
      }>(sql`
        SELECT t.id, t.text, t.lang, t.is_card, t.awaiting_approval, t.in_sample_set, t.meaning_count,
               t.updated_at, ${sort.key} AS sort_key
        FROM terms AS t WHERE ${where} ${after}
        ORDER BY ${order} LIMIT ${limit}`),
      cursor
        ? Promise.resolve(null)
        : this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM terms AS t WHERE ${where}`),
    ]);
    const pageIds = rows.map((r) => r.id);
    const [translations, glossLangs, hints, saved, topics] = pageIds.length
      ? await Promise.all([
          this.db.all<{ term_id: string; lang: string; n: number }>(sql`
            SELECT mine.term_id, ot.lang, COUNT(*) AS n
            FROM json_each(${ids(pageIds)}) AS j
            JOIN term_meanings AS mine ON mine.term_id = j.value
            JOIN terms AS me ON me.id = mine.term_id
            JOIN term_meanings AS other ON other.meaning_id = mine.meaning_id AND other.term_id <> mine.term_id
            JOIN terms AS ot ON ot.id = other.term_id AND ot.deleted_at IS NULL AND ot.lang <> me.lang
            GROUP BY mine.term_id, ot.lang`),
          this.db.all<{ term_id: string; lang: string }>(sql`
            SELECT DISTINCT tm.term_id, e.lang FROM json_each(${ids(pageIds)}) AS j
            JOIN term_meanings AS tm ON tm.term_id = j.value
            JOIN meaning_glosses AS e ON e.meaning_id = tm.meaning_id
            ORDER BY e.lang`),
          this.db.all<{ term_id: string; n: number }>(sql`
            SELECT tm.term_id, SUM(json_array_length(tm.hints)) AS n FROM json_each(${ids(pageIds)}) AS j
            JOIN term_meanings AS tm ON tm.term_id = j.value GROUP BY tm.term_id`),
          this.db.all<{ term_id: string; n: number }>(sql`
            SELECT s.term_id, COUNT(DISTINCT s.user_id) AS n FROM json_each(${ids(pageIds)}) AS j
            JOIN user_saved_cards AS s ON s.term_id = j.value GROUP BY s.term_id`),
          topicsForTerms(this.db, pageIds),
        ])
      : [[], [], [], [], new Map<string, TopicRef[]>()];
    return {
      rows: rows.map((r) => ({
        id: r.id,
        text: r.text,
        lang: r.lang,
        isCard: r.is_card === 1,
        awaitingApproval: r.awaiting_approval === 1,
        inSampleSet: r.in_sample_set === 1,
        meaningCount: r.meaning_count,
        updatedAt: r.updated_at,
        translationCounts: Object.fromEntries(
          translations.filter((x) => x.term_id === r.id).map((x) => [x.lang, x.n]),
        ),
        glossLangs: glossLangs.filter((x) => x.term_id === r.id).map((x) => x.lang),
        hintCount: hints.find((x) => x.term_id === r.id)?.n ?? 0,
        savedCount: saved.find((x) => x.term_id === r.id)?.n ?? 0,
        topics: topics.get(r.id) ?? [],
        sortKey: r.sort_key,
      })),
      total: total === null ? null : (total?.n ?? 0),
    };
  }

  async listTrash(limit: number): Promise<TrashRow[]> {
    const rows = await this.db.all<{
      id: string;
      text: string;
      lang: string;
      deleted_at: number;
      deleted_by: string | null;
      deleted_by_name: string | null;
    }>(sql`
      SELECT t.id, t.text, t.lang, t.deleted_at, t.deleted_by, u.name AS deleted_by_name
      FROM terms AS t LEFT JOIN "user" AS u ON u.id = t.deleted_by
      WHERE t.deleted_at IS NOT NULL ORDER BY t.deleted_at DESC LIMIT ${limit}`);
    return rows.map((r) => ({
      id: r.id,
      text: r.text,
      lang: r.lang,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by ? { id: r.deleted_by, name: r.deleted_by_name ?? '' } : null,
    }));
  }

  /** Trashed terms deleted at or before `cutoff`, oldest first. */
  async expiredTrash(cutoff: number, limit: number): Promise<TermRecord[]> {
    const rows = await this.db.all<TermDbRow>(sql`
      SELECT ${TERM_COLUMNS} FROM terms AS t
      WHERE t.deleted_at IS NOT NULL AND t.deleted_at <= ${cutoff}
      ORDER BY t.deleted_at ASC LIMIT ${limit}`);
    return rows.map(toRecord);
  }
}

// ---------------------------------------------------------------------------------------------
// Statement builders (used inside the term service's batches)
// ---------------------------------------------------------------------------------------------

export type NewTermRow = {
  id: string;
  lang: string;
  text: string;
  isCard: boolean;
  awaitingApproval: boolean;
  inSampleSet: boolean;
  literal: Record<string, string[]>;
  literalSameAsTranslation: string[];
  createdBy: string | null;
};

export function insertTerm(t: NewTermRow, now: number): SQL {
  return sql`
    INSERT INTO terms (id, lang, text, normalized_text, letters_text, is_card, awaiting_approval,
      in_sample_set, literal, literal_same_as_translation, created_by, created_at, updated_at)
    VALUES (${t.id}, ${t.lang}, ${t.text}, ${normalize(t.text)}, ${lettersKey(t.text)}, ${t.isCard ? 1 : 0},
      ${t.awaitingApproval ? 1 : 0}, ${t.inSampleSet ? 1 : 0}, ${JSON.stringify(t.literal)},
      ${JSON.stringify(t.literalSameAsTranslation)}, ${t.createdBy}, ${now}, ${now})`;
}

export function insertMeaning(id: string, now: number): SQL {
  return sql`INSERT INTO meanings (id, created_at, updated_at) VALUES (${id}, ${now}, ${now})`;
}

export function setGlosses(
  meaningId: string,
  set: Record<string, string>,
  remove: readonly string[],
  when?: SQL,
): SQL[] {
  const out: SQL[] = [];
  const guard = when ? sql`AND ${when}` : sql``;
  if (remove.length > 0) {
    out.push(sql`DELETE FROM meaning_glosses WHERE meaning_id = ${meaningId}
      AND lang IN (SELECT value FROM json_each(${JSON.stringify(remove)})) ${guard}`);
  }
  const entries = Object.entries(set);
  if (entries.length > 0) {
    out.push(sql`
      INSERT INTO meaning_glosses (meaning_id, lang, text)
      SELECT ${meaningId}, json_extract(value, '$[0]'), json_extract(value, '$[1]')
      FROM json_each(${JSON.stringify(entries)}) WHERE true ${guard}
      ON CONFLICT (meaning_id, lang) DO UPDATE SET text = excluded.text`);
  }
  return out;
}

/**
 * Links a term to a meaning (if not linked yet), last in the term's meanings and last among the
 * meaning's terms of its language, unless positions are given.
 */
export function insertLink(
  termId: string,
  meaningId: string,
  lists: { hints?: readonly string[]; otherSynonyms?: readonly string[] } = {},
  positions: { inTerm?: number; inMeaning?: number } = {},
): SQL {
  const inTerm =
    positions.inTerm ??
    sql`COALESCE((SELECT MAX(position_in_term) FROM term_meanings WHERE term_id = ${termId}), 0) + 1`;
  const inMeaning =
    positions.inMeaning ??
    sql`COALESCE((SELECT MAX(tm.position_in_meaning) FROM term_meanings AS tm
      JOIN terms AS x ON x.id = tm.term_id
      WHERE tm.meaning_id = ${meaningId} AND x.lang = (SELECT lang FROM terms WHERE id = ${termId})), 0) + 1`;
  return sql`
    INSERT OR IGNORE INTO term_meanings (term_id, meaning_id, position_in_term, position_in_meaning,
      hints, other_synonyms)
    VALUES (${termId}, ${meaningId}, ${inTerm}, ${inMeaning}, ${JSON.stringify(lists.hints ?? [])},
      ${JSON.stringify(lists.otherSynonyms ?? [])})`;
}

export function deleteLink(termId: string, meaningId: string): SQL {
  return sql`DELETE FROM term_meanings WHERE term_id = ${termId} AND meaning_id = ${meaningId}`;
}

/** Deletes those meanings that no term uses any more. */
export function deleteOrphanMeanings(meaningIds: readonly string[]): SQL {
  return sql`DELETE FROM meanings WHERE id IN (SELECT value FROM json_each(${JSON.stringify(meaningIds)}))
    AND NOT EXISTS (SELECT 1 FROM term_meanings tm WHERE tm.meaning_id = meanings.id)`;
}

/** Links a term to the given topics (existing ones only). */
export function linkTopics(termId: string, topicIds: readonly number[], when?: SQL): SQL {
  return sql`
    INSERT OR IGNORE INTO term_topics (term_id, topic_id)
    SELECT ${termId}, c.id FROM topics AS c
    WHERE c.id IN (SELECT value FROM json_each(${JSON.stringify(topicIds)})) ${when ? sql`AND ${when}` : sql``}`;
}

/** Bumps a term's version (a change to its meanings or lists). */
export function bumpTerm(termId: string, now: number, version?: number): SQL {
  return sql`UPDATE terms SET version = version + 1, updated_at = ${now}
    WHERE id = ${termId} ${version === undefined ? sql`` : sql`AND version = ${version}`}`;
}

export function bumpMeaning(meaningId: string, now: number, version?: number): SQL {
  return sql`UPDATE meanings SET version = version + 1, updated_at = ${now}
    WHERE id = ${meaningId} ${version === undefined ? sql`` : sql`AND version = ${version}`}`;
}
