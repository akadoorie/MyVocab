import {
  LITERAL_SAME_MARKER,
  perLanguageColumn,
  parseImportCsv,
  planImport,
  termIdentityKey,
  termLettersKey,
  toLanguageMap,
  type CsvIssue,
  type ExistingMeaning,
  type ExistingTerm,
  type ImportPlan,
  type ImportTotals,
  type MeaningRef,
  type TermRef,
} from '@myvocab/core';
import { sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import type { D1ImportWriter } from '../repositories/d1/import-writer';
import type { D1TermRepository } from '../repositories/d1/terms';
import type { Actor, LanguageRepository, TopicRepository } from '../repositories/interfaces';
import type { DerivedDataService } from './derived-data-service';

/** Admin upload limits (PRD §8.3). `pnpm db:seed` passes no limits. */
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;

export type ImportInput = {
  csvText: string;
  fileName: string;
  dryRun: boolean;
  createMissingTopics: boolean;
  actor: Actor;
  limits?: { maxBytes: number; maxRows: number } | null;
};

export type ImportReport = {
  dryRun: boolean;
  committed: boolean;
  totals: ImportTotals | null;
  errors: CsvIssue[];
  warnings: CsvIssue[];
  /** Terms that changed while the import ran and were left untouched (re-run to merge them). */
  skippedConcurrent: number;
  batches: number;
};

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * CSV import (PRD §8.3), shared by the admin upload and `pnpm db:seed`. Dry run parses, validates
 * and plans without writing. Commit is refused if the plan has errors. The derived data of every
 * touched term is rebuilt after the write.
 */
export class CsvImportService {
  constructor(
    private readonly deps: {
      db: Db;
      languages: LanguageRepository;
      topics: TopicRepository;
      terms: D1TermRepository;
      writer: D1ImportWriter;
      derived: DerivedDataService;
    },
  ) {}

  /**
   * Existing terms the file names, with their topics and meaning links, and every existing term
   * with the letters of a row, for the same-letters rule (D-269).
   */
  private async existingTerms(keys: { lang: string; text: string }[]) {
    const alike = await this.deps.terms.findByLetters(keys);
    const sameLetters = new Map<string, { text: string }[]>();
    for (const t of alike) {
      const lKey = termLettersKey(t.lang, t.text);
      sameLetters.set(lKey, [...(sameLetters.get(lKey) ?? []), { text: t.text }]);
    }
    const named = new Set(keys.map((k) => termIdentityKey(k.lang, k.text)));
    const found = alike.filter((t) => named.has(termIdentityKey(t.lang, t.text)));
    const ids = found.map((t) => t.id);
    const links = ids.length
      ? await this.deps.db.all<{
          term_id: string;
          meaning_id: string;
          hints: string;
          other_synonyms: string;
        }>(sql`
          SELECT tm.term_id, tm.meaning_id, tm.hints, tm.other_synonyms FROM json_each(${JSON.stringify(ids)}) AS j
          JOIN term_meanings AS tm ON tm.term_id = j.value ORDER BY tm.term_id, tm.position_in_term`)
      : [];
    const out = new Map<string, ExistingTerm & { version: number }>();
    for (const t of found) {
      out.set(termIdentityKey(t.lang, t.text), {
        id: t.id,
        lang: t.lang,
        text: t.text,
        topics: t.topicSlugs,
        inSampleSet: t.inSampleSet,
        literal: t.literal,
        literalSameAsTranslation: t.literalSameAsTranslation,
        links: links
          .filter((l) => l.term_id === t.id)
          .map((l) => ({
            meaningId: l.meaning_id,
            hints: JSON.parse(l.hints) as string[],
            otherSynonyms: JSON.parse(l.other_synonyms) as string[],
          })),
        version: t.version,
      });
    }
    return { terms: out, sameLetters };
  }

  private async existingMeanings(ids: string[]): Promise<Map<string, ExistingMeaning>> {
    const out = new Map<string, ExistingMeaning>();
    if (ids.length === 0) return out;
    const rows = await this.deps.db.all<{
      id: string;
      lang: string | null;
      text: string | null;
    }>(sql`
      SELECT m.id, e.lang, e.text FROM json_each(${JSON.stringify(ids)}) AS j
      JOIN meanings AS m ON m.id = j.value
      LEFT JOIN meaning_glosses AS e ON e.meaning_id = m.id`);
    for (const r of rows) {
      const m = out.get(r.id) ?? { id: r.id, glosses: {} };
      if (r.lang && r.text !== null) m.glosses[r.lang] = r.text;
      out.set(r.id, m);
    }
    return out;
  }

  /**
   * "Same as the translation" needs exactly one translation in that language once the file is
   * merged (D-133): the planner can't see the other terms on existing meanings, so it's checked here.
   */
  private async sameAsTranslationErrors(
    plan: ImportPlan,
    existingTerms: ReadonlyMap<string, ExistingTerm>,
  ): Promise<CsvIssue[]> {
    type Flagged = { key: string; langs: readonly string[]; rows: number[] };
    const flagged: Flagged[] = [
      ...plan.termCreates
        .filter((t) => t.literalSameAsTranslation.length > 0)
        .map((t) => ({ key: `new:${t.key}`, langs: t.literalSameAsTranslation, rows: t.rows })),
      ...plan.termUpdates
        .filter((t) => t.literalSameAsTranslation.length > 0)
        .map((t) => ({ key: `id:${t.id}`, langs: t.literalSameAsTranslation, rows: t.rows })),
    ];
    if (flagged.length === 0) return [];

    // Every term on every meaning involved: the existing links plus the file's new ones.
    const termKey = (ref: TermRef) =>
      'existingId' in ref ? `id:${ref.existingId}` : `new:${ref.newKey}`;
    const meaningKey = (ref: MeaningRef) =>
      'existingId' in ref ? `id:${ref.existingId}` : `new:${ref.newRef}`;
    const langOf = new Map<string, string>();
    for (const t of plan.termCreates) langOf.set(`new:${t.key}`, t.lang);
    for (const t of existingTerms.values()) langOf.set(`id:${t.id}`, t.lang);
    const meaningsOf = new Map<string, Set<string>>();
    const termsOn = new Map<string, Set<string>>();
    const link = (term: string, meaning: string) => {
      meaningsOf.set(term, (meaningsOf.get(term) ?? new Set()).add(meaning));
      termsOn.set(meaning, (termsOn.get(meaning) ?? new Set()).add(term));
    };
    for (const t of existingTerms.values())
      for (const l of t.links) link(`id:${t.id}`, `id:${l.meaningId}`);
    for (const l of plan.links) link(termKey(l.term), meaningKey(l.meaning));
    const existingMeaningIds = [...termsOn.keys()]
      .filter((k) => k.startsWith('id:'))
      .map((k) => k.slice(3));
    if (existingMeaningIds.length > 0) {
      const rows = await this.deps.db.all<{
        meaning_id: string;
        term_id: string;
        lang: string;
      }>(sql`
        SELECT tm.meaning_id, tm.term_id, t.lang FROM json_each(${JSON.stringify(existingMeaningIds)}) AS j
        JOIN term_meanings AS tm ON tm.meaning_id = j.value
        JOIN terms AS t ON t.id = tm.term_id AND t.deleted_at IS NULL`);
      for (const r of rows) {
        langOf.set(`id:${r.term_id}`, r.lang);
        link(`id:${r.term_id}`, `id:${r.meaning_id}`);
      }
    }

    const errors: CsvIssue[] = [];
    for (const f of flagged) {
      for (const lang of f.langs) {
        const translations = new Set<string>();
        for (const m of meaningsOf.get(f.key) ?? []) {
          for (const other of termsOn.get(m) ?? [])
            if (langOf.get(other) === lang) translations.add(other);
        }
        if (translations.size !== 1) {
          errors.push({
            row: f.rows[0] ?? 0,
            column: perLanguageColumn('literal', lang),
            message:
              translations.size === 0
                ? `"${LITERAL_SAME_MARKER}" needs a translation in that language`
                : `"${LITERAL_SAME_MARKER}" needs exactly one translation in that language`,
          });
        }
      }
    }
    return errors;
  }

  async run(input: ImportInput): Promise<ImportReport> {
    const limits =
      input.limits === undefined
        ? { maxBytes: IMPORT_MAX_BYTES, maxRows: IMPORT_MAX_ROWS }
        : input.limits;
    const report: ImportReport = {
      dryRun: input.dryRun,
      committed: false,
      totals: null,
      errors: [],
      warnings: [],
      skippedConcurrent: 0,
      batches: 0,
    };
    if (limits && new TextEncoder().encode(input.csvText).length > limits.maxBytes) {
      report.errors.push({
        row: 0,
        column: '',
        message: `The file is larger than ${limits.maxBytes / 1024 / 1024} MB`,
      });
      return report;
    }

    // Every known language, inactive ones too, so content can be prepared (D-027).
    const languages = toLanguageMap(await this.deps.languages.listAll());
    const parsed = parseImportCsv(input.csvText, {
      languages,
      ...(limits ? { maxRows: limits.maxRows } : {}),
    });
    report.errors.push(...parsed.errors);
    if (parsed.errors.some((e) => e.row <= 1)) return report; // file-level problems: stop here

    const keys = parsed.rows.map((r) => ({ lang: r.lang, text: r.text }));
    const meaningUuids = [
      ...new Set(
        parsed.rows.flatMap((r) => (r.meaning && 'id' in r.meaning ? [r.meaning.id] : [])),
      ),
    ];
    const [existing, existingMeanings, topics] = await Promise.all([
      this.existingTerms(keys),
      this.existingMeanings(meaningUuids),
      this.deps.topics.listAll(),
    ]);
    const existingTerms = existing.terms;
    const plan = planImport(parsed.rows, {
      languages,
      existingTerms,
      sameLetters: existing.sameLetters,
      existingMeanings,
      knownTopics: new Set(topics.map((c) => c.slug)),
      builtinTopics: new Set(topics.filter((c) => c.builtin).map((c) => c.slug)),
      createMissingTopics: input.createMissingTopics,
      // Topics that can't be together on one term, by slug, both ways (D-046).
      exclusions: new Map(
        topics.flatMap((t) => {
          const partner = topics.find((p) => p.id === t.excludesTopicId);
          return partner ? [[t.slug, partner.slug] as [string, string]] : [];
        }),
      ),
    });
    report.errors.push(
      ...plan.errors,
      ...(await this.sameAsTranslationErrors(plan, existingTerms)),
    );
    report.errors.sort((a, b) => a.row - b.row);
    report.warnings = [...parsed.warnings, ...plan.warnings];
    report.totals = plan.totals;
    if (input.dryRun || report.errors.length > 0) return report;

    const versions = new Map([...existingTerms.values()].map((t) => [t.id, t.version]));
    const result = await this.deps.writer.write(plan, versions, input.actor, {
      fileName: input.fileName,
      sha256: await sha256Hex(input.csvText),
      totals: plan.totals,
    });
    // The import marked every touched term (and the terms sharing their meanings) for a rebuild.
    while (
      (await this.deps.derived.refreshPending(DERIVED_AFTER_IMPORT)) === DERIVED_AFTER_IMPORT
    ) {
      /* keep going until every marked term is rebuilt */
    }
    report.committed = true;
    report.skippedConcurrent = result.skippedConcurrent;
    report.batches = result.batches;
    return report;
  }
}

/** Marked terms rebuilt per round after an import. */
const DERIVED_AFTER_IMPORT = 500;
