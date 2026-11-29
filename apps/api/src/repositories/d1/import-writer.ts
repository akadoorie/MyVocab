import type { ImportPlan, ImportTotals, MeaningRef, TermRef } from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { auditInsert, runBatch } from '../../db/batch';
import type { Actor } from '../interfaces';
import { insertLink, insertMeaning, insertTerm, setExplanations } from './terms';

/** Statements per D1 batch. A batch is one transaction and one query (D1 limits). */
export const STATEMENTS_PER_BATCH = 500;

/** "electronics-devices" → "Electronics Devices" (PRD §8.3, "Create missing topics"). */
export function slugToName(slug: string): string {
  return slug
    .split('-')
    .map((w) => (w ? w[0]?.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export type ImportAuditInfo = { fileName: string; sha256: string; totals: ImportTotals };

export type ImportWriteResult = {
  /** Terms whose update was skipped because they changed while the import ran. */
  skippedConcurrent: number;
  batches: number;
  /** Every term the import touched (their derived rows are rebuilt next). */
  affectedTermIds: string[];
};

/**
 * Writes an import plan (PRD §8.3): new topics, terms, meanings, explanations, links and lists, and
 * one `csv.import` audit entry. Batches run in order (terms and meanings before their links).
 */
export class D1ImportWriter {
  constructor(
    private readonly d1: D1Database,
    private readonly now: () => number = Date.now,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async write(
    plan: ImportPlan,
    versions: ReadonlyMap<string, number>,
    actor: Actor,
    audit: ImportAuditInfo,
  ): Promise<ImportWriteResult> {
    const now = this.now();
    const statements: SQL[] = [];
    const updateIndexes: number[] = [];
    const termIds = new Map<string, string>(); // new term key → id
    const meaningIds = new Map<string, string>(); // new meaning ref → id
    const affected = new Set<string>();

    for (const slug of plan.newTopics) {
      statements.push(sql`INSERT INTO topics (slug, name, created_at, updated_at)
        VALUES (${slug}, ${slugToName(slug)}, ${now}, ${now}) ON CONFLICT (slug) DO NOTHING`);
    }
    const topicIdsOf = (slugs: readonly string[]) =>
      sql`(SELECT json_group_array(id) FROM topics WHERE slug IN (SELECT value FROM json_each(${JSON.stringify(slugs)})))`;

    for (const t of plan.termCreates) {
      const id = this.newId();
      termIds.set(t.key, id);
      affected.add(id);
      statements.push(
        insertTerm(
          {
            id,
            lang: t.lang,
            text: t.text,
            isCard: t.isCard,
            awaitingApproval: false,
            inSampleSet: t.inSampleSet,
            literal: t.literal,
            literalSameAsTranslation: t.literalSameAsTranslation,
            createdBy: actor?.userId ?? null,
          },
          now,
        ),
      );
      if (t.topics.length > 0) {
        statements.push(sql`INSERT OR IGNORE INTO term_topics (term_id, topic_id)
          SELECT ${id}, value FROM json_each(${topicIdsOf(t.topics)})`);
      }
    }

    for (const u of plan.termUpdates) {
      if (!u.changed) continue;
      const version = versions.get(u.id);
      if (version === undefined) continue;
      affected.add(u.id);
      const current = sql`EXISTS (SELECT 1 FROM terms WHERE id = ${u.id} AND version = ${version} AND deleted_at IS NULL)`;
      if (u.topicsToAdd.length > 0) {
        statements.push(sql`INSERT OR IGNORE INTO term_topics (term_id, topic_id)
          SELECT ${u.id}, value FROM json_each(${topicIdsOf(u.topicsToAdd)}) WHERE ${current}`);
      }
      updateIndexes.push(statements.length);
      statements.push(sql`UPDATE terms SET literal = ${JSON.stringify(u.literal)},
          literal_same_as_translation = ${JSON.stringify(u.literalSameAsTranslation)},
          ${u.inSampleSet === undefined ? sql`` : sql`in_sample_set = ${u.inSampleSet ? 1 : 0},`}
          version = version + 1, updated_at = ${now}
        WHERE id = ${u.id} AND version = ${version} AND deleted_at IS NULL`);
    }

    for (const m of plan.meaningCreates) {
      const id = m.id ?? this.newId();
      meaningIds.set(m.ref, id);
      statements.push(insertMeaning(id, now), ...setExplanations(id, m.explanations, []));
    }
    for (const m of plan.meaningUpdates) {
      // Only explanations the meaning didn't have (the planner never overwrites).
      statements.push(sql`INSERT OR IGNORE INTO meaning_explanations (meaning_id, lang, text)
        SELECT ${m.id}, json_extract(value, '$[0]'), json_extract(value, '$[1]')
        FROM json_each(${JSON.stringify(Object.entries(m.explanationsToSet))})`);
      statements.push(
        sql`UPDATE meanings SET version = version + 1, updated_at = ${now} WHERE id = ${m.id}`,
      );
      statements.push(sql`INSERT INTO term_derived_pending (term_id, marked_at)
        SELECT term_id, ${now} FROM term_meanings WHERE meaning_id = ${m.id}
        ON CONFLICT (term_id) DO UPDATE SET marked_at = excluded.marked_at`);
    }

    const termIdOf = (ref: TermRef) =>
      'existingId' in ref ? ref.existingId : (termIds.get(ref.newKey) as string);
    const meaningIdOf = (ref: MeaningRef) =>
      'existingId' in ref ? ref.existingId : (meaningIds.get(ref.newRef) as string);
    for (const l of plan.links) {
      if (!l.changed) continue;
      const termId = termIdOf(l.term);
      const meaningId = meaningIdOf(l.meaning);
      affected.add(termId);
      if (l.isNew) {
        statements.push(
          insertLink(
            termId,
            meaningId,
            { hints: l.hints, otherSynonyms: l.otherSynonyms },
            l.positionInMeaning === undefined ? {} : { inMeaning: l.positionInMeaning },
          ),
        );
        // The other terms on the meaning get a new translation or synonym.
        statements.push(sql`INSERT INTO term_derived_pending (term_id, marked_at)
          SELECT term_id, ${now} FROM term_meanings WHERE meaning_id = ${meaningId}
          ON CONFLICT (term_id) DO UPDATE SET marked_at = excluded.marked_at`);
      } else {
        statements.push(sql`UPDATE term_meanings SET hints = ${JSON.stringify(l.hints)},
            other_synonyms = ${JSON.stringify(l.otherSynonyms)}
          WHERE term_id = ${termId} AND meaning_id = ${meaningId}`);
      }
    }
    const touched = [...affected];
    statements.push(sql`INSERT INTO term_derived_pending (term_id, marked_at)
      SELECT value, ${now} FROM json_each(${JSON.stringify(touched)}) WHERE value IN (SELECT id FROM terms)
      ON CONFLICT (term_id) DO UPDATE SET marked_at = excluded.marked_at`);
    statements.push(
      auditInsert(
        {
          actor,
          action: 'csv.import',
          entityType: 'import',
          entityId: null,
          details: { fileName: audit.fileName, sha256: audit.sha256, totals: audit.totals },
        },
        now,
      ),
    );

    let skippedConcurrent = 0;
    let batches = 0;
    for (let i = 0; i < statements.length; i += STATEMENTS_PER_BATCH) {
      const chunk = statements.slice(i, i + STATEMENTS_PER_BATCH);
      const results = await runBatch(this.d1, chunk);
      batches++;
      for (const index of updateIndexes) {
        if (
          index >= i &&
          index < i + chunk.length &&
          (results[index - i]?.meta.changes ?? 0) === 0
        ) {
          skippedConcurrent++;
        }
      }
    }
    return { skippedConcurrent, batches, affectedTermIds: touched };
  }
}
