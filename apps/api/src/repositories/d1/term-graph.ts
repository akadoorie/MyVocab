import type { TermData, TermMeaning } from '@myvocab/core';
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client';

/** A term with everything the card builder and the derived data need. */
export type TermNode = {
  data: TermData;
  isCard: boolean;
  awaitingApproval: boolean;
  inSampleSet: boolean;
  deleted: boolean;
  topicIds: number[];
};

const ids = (list: readonly string[]) => JSON.stringify(list);

/**
 * Loads terms with their meanings (explanations, the other terms on each meaning, and the term's
 * hints and other synonyms there), in a fixed number of queries whatever the count.
 */
export class D1TermGraph {
  constructor(private readonly db: Db) {}

  async load(termIds: readonly string[]): Promise<Map<string, TermNode>> {
    const out = new Map<string, TermNode>();
    if (termIds.length === 0) return out;
    const [terms, links, topics] = await Promise.all([
      this.db.all<{
        id: string;
        lang: string;
        text: string;
        literal: string;
        literal_same_as_translation: string;
        is_card: number;
        awaiting_approval: number;
        in_sample_set: number;
        deleted_at: number | null;
      }>(sql`
        SELECT t.id, t.lang, t.text, t.literal, t.literal_same_as_translation, t.is_card,
               t.awaiting_approval, t.in_sample_set, t.deleted_at
        FROM json_each(${ids(termIds)}) AS j JOIN terms AS t ON t.id = j.value`),
      this.db.all<{
        term_id: string;
        meaning_id: string;
        hints: string;
        other_synonyms: string;
      }>(sql`
        SELECT tm.term_id, tm.meaning_id, tm.hints, tm.other_synonyms
        FROM json_each(${ids(termIds)}) AS j JOIN term_meanings AS tm ON tm.term_id = j.value
        ORDER BY tm.term_id, tm.position_in_term`),
      this.db.all<{ term_id: string; topic_id: number }>(sql`
        SELECT tt.term_id, tt.topic_id
        FROM json_each(${ids(termIds)}) AS j JOIN term_topics AS tt ON tt.term_id = j.value`),
    ]);
    const meaningIds = [...new Set(links.map((l) => l.meaning_id))];
    const [explanations, members] = meaningIds.length
      ? await Promise.all([
          this.db.all<{ meaning_id: string; lang: string; text: string }>(sql`
            SELECT e.meaning_id, e.lang, e.text
            FROM json_each(${ids(meaningIds)}) AS j
            JOIN meaning_explanations AS e ON e.meaning_id = j.value`),
          // The terms on each meaning (not in Trash), in their order per language.
          this.db.all<{ meaning_id: string; id: string; lang: string; text: string }>(sql`
            SELECT tm.meaning_id, t.id, t.lang, t.text
            FROM json_each(${ids(meaningIds)}) AS j
            JOIN term_meanings AS tm ON tm.meaning_id = j.value
            JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL
            ORDER BY tm.meaning_id, t.lang, tm.position_in_meaning, t.id`),
        ])
      : [[], []];

    const explanationsOf = new Map<string, Record<string, string>>();
    for (const e of explanations) {
      const map = explanationsOf.get(e.meaning_id) ?? {};
      map[e.lang] = e.text;
      explanationsOf.set(e.meaning_id, map);
    }
    const membersOf = new Map<string, { termId: string; lang: string; text: string }[]>();
    for (const m of members) {
      const list = membersOf.get(m.meaning_id) ?? [];
      list.push({ termId: m.id, lang: m.lang, text: m.text });
      membersOf.set(m.meaning_id, list);
    }
    const linksOf = new Map<string, TermMeaning[]>();
    for (const l of links) {
      const list = linksOf.get(l.term_id) ?? [];
      list.push({
        meaningId: l.meaning_id,
        explanations: explanationsOf.get(l.meaning_id) ?? {},
        terms: (membersOf.get(l.meaning_id) ?? []).filter((m) => m.termId !== l.term_id),
        hints: JSON.parse(l.hints) as string[],
        otherSynonyms: JSON.parse(l.other_synonyms) as string[],
      });
      linksOf.set(l.term_id, list);
    }
    const topicsOf = new Map<string, number[]>();
    for (const t of topics)
      topicsOf.set(t.term_id, [...(topicsOf.get(t.term_id) ?? []), t.topic_id]);

    for (const t of terms) {
      out.set(t.id, {
        data: {
          id: t.id,
          lang: t.lang,
          text: t.text,
          literal: JSON.parse(t.literal) as Record<string, string[]>,
          literalSameAsTranslation: JSON.parse(t.literal_same_as_translation) as string[],
          meanings: linksOf.get(t.id) ?? [],
        },
        isCard: t.is_card === 1,
        awaitingApproval: t.awaiting_approval === 1,
        inSampleSet: t.in_sample_set === 1,
        deleted: t.deleted_at !== null,
        topicIds: (topicsOf.get(t.id) ?? []).sort((a, b) => a - b),
      });
    }
    return out;
  }

  /** The given terms plus every term sharing a meaning with them (their cards show each other). */
  async related(termIds: readonly string[]): Promise<string[]> {
    if (termIds.length === 0) return [];
    const rows = await this.db.all<{ term_id: string }>(sql`
      SELECT DISTINCT other.term_id
      FROM json_each(${ids(termIds)}) AS j
      JOIN term_meanings AS mine ON mine.term_id = j.value
      JOIN term_meanings AS other ON other.meaning_id = mine.meaning_id`);
    return [...new Set([...termIds, ...rows.map((r) => r.term_id)])];
  }

  /** The terms on the given meanings. */
  async termsOfMeanings(meaningIds: readonly string[]): Promise<string[]> {
    if (meaningIds.length === 0) return [];
    const rows = await this.db.all<{ term_id: string }>(sql`
      SELECT DISTINCT tm.term_id FROM json_each(${ids(meaningIds)}) AS j
      JOIN term_meanings AS tm ON tm.meaning_id = j.value`);
    return rows.map((r) => r.term_id);
  }
}
