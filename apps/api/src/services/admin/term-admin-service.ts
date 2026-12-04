import {
  ADMIN_PAGE_SIZE,
  type AdminMeaning,
  type AdminTerm,
  type AdminTermCreate,
  type AdminTermListFilter,
  type AdminTermListResponse,
  type AdminTermPatch,
  type BulkTopicsResponse,
  type NewMeaning,
  type TrashTerm,
} from '@myvocab/contracts';
import {
  normalize,
  playableTargets,
  termIssues,
  toLanguageMap,
  translationCount,
  validateGlosses,
  validateTermFields,
  validateTermMeaningLists,
  type LanguageMap,
  type TermIssue,
} from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert } from '../../db/batch';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import type { D1TermGraph } from '../../repositories/d1/term-graph';
import {
  bumpMeaning,
  bumpTerm,
  deleteLink,
  deleteOrphanMeanings,
  insertLink,
  insertMeaning,
  insertTerm,
  linkTopics,
  setGlosses,
  type D1TermRepository,
  type TermListCursor,
  type TermMeaningRow,
  type TermRecord,
} from '../../repositories/d1/terms';
import type {
  Actor,
  LanguageRepository,
  LanguageRow,
  TopicRepository,
} from '../../repositories/interfaces';
import type { DerivedDataService } from '../derived-data-service';
import { invalidateDerived } from '../derived-data-service';
import { decodeCursor, encodeCursor } from '../../lib/cursor';
import type { SettingsService } from '../settings-service';

const HOUR = 60 * 60 * 1000;
/** Terms purged per cron run, in one batch. */
export const PURGE_BATCH = 100;

type Ctx = { all: LanguageRow[]; map: LanguageMap; codes: string[]; activeCodes: string[] };

function decodeListCursor(raw: string | undefined): TermListCursor | null {
  if (!raw) return null;
  const c = decodeCursor(raw) as Partial<TermListCursor> | null;
  if (c && typeof c.id === 'string' && (typeof c.k === 'number' || typeof c.k === 'string')) {
    return c as TermListCursor;
  }
  throw new ValidationError('Invalid cursor');
}

const issuesError = (issues: readonly TermIssue[]) =>
  new ValidationError(
    issues[0]?.message ?? 'Invalid term',
    issues.map(({ path, message }) => ({ path, message })),
  );

const duplicateError = (termId?: string | null) =>
  new ConflictError('A term with the same text already exists in this language', {
    reason: 'duplicate',
    ...(termId ? { termId } : {}),
  });
const staleError = () =>
  new ConflictError('This term was changed by someone else. Your last change was not saved.', {
    reason: 'stale',
  });
const isUniqueViolation = (e: unknown) =>
  String((e as Error)?.message ?? e).includes('UNIQUE constraint failed');
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The full JSON snapshot kept in the audit log for trash / restore / purge (FR-A24). */
export function termSnapshot(rec: TermRecord, meanings: readonly TermMeaningRow[]) {
  return {
    termId: rec.id,
    lang: rec.lang,
    text: rec.text,
    isCard: rec.isCard,
    awaitingApproval: rec.awaitingApproval,
    inSampleSet: rec.inSampleSet,
    topics: rec.topicSlugs,
    literal: rec.literal,
    literalSameAsTranslation: rec.literalSameAsTranslation,
    meanings: meanings.map((m) => ({
      meaningId: m.meaningId,
      glosses: m.glosses,
      terms: m.terms.map((t) => ({ lang: t.lang, text: t.text })),
      hints: m.hints,
      otherSynonyms: m.otherSynonyms,
    })),
    version: rec.version,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    deletedAt: rec.deletedAt,
    deletedBy: rec.deletedBy,
  };
}

/** Terms and meanings in the admin area (PRD §7.2–7.3, §12.4). */
export class TermAdminService {
  constructor(
    private readonly deps: {
      terms: D1TermRepository;
      graph: D1TermGraph;
      derived: DerivedDataService;
      languages: LanguageRepository;
      topics: TopicRepository;
      settings: SettingsService;
      now?: () => number;
      newId?: () => string;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  private newId(): string {
    return (this.deps.newId ?? (() => crypto.randomUUID()))();
  }

  private async ctx(): Promise<Ctx> {
    const all = await this.deps.languages.listAll();
    return {
      all,
      map: toLanguageMap(all),
      codes: all.map((l) => l.code),
      activeCodes: all.filter((l) => l.isActive).map((l) => l.code),
    };
  }

  /** Runs a change batch with its audit entry and the derived-data invalidation, then rebuilds. */
  private async commit(statements: SQL[], affected: readonly string[]) {
    const now = this.now();
    const unique = [...new Set(affected)];
    const results = await this.deps.terms.run([...statements, ...invalidateDerived(unique, now)]);
    await this.deps.derived.refresh(unique);
    return results;
  }

  private async checkTopics(ids: readonly number[] | undefined): Promise<number[] | undefined> {
    if (ids === undefined) return undefined;
    const unique = [...new Set(ids)].sort((a, b) => a - b);
    const all = await this.deps.topics.listAll();
    const byId = new Map(all.map((t) => [t.id, t]));
    const missing = unique.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new ValidationError('Unknown topic', [
        { path: 'topicIds', message: `Unknown topic: ${missing.join(', ')}` },
      ]);
    }
    for (const id of unique) {
      const topic = byId.get(id);
      const partner = topic?.excludesTopicId ? byId.get(topic.excludesTopicId) : undefined;
      if (topic && partner && id < partner.id && unique.includes(partner.id)) {
        const message = `A term can't be in both “${topic.name}” and “${partner.name}”`;
        throw new ValidationError(message, [{ path: 'topicIds', message }]);
      }
    }
    return unique;
  }

  private async live(id: string): Promise<TermRecord> {
    const rec = await this.deps.terms.get(id);
    if (!rec || rec.deletedAt !== null) throw new NotFoundError('Term not found');
    return rec;
  }

  // -------------------------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------------------------

  async get(id: string): Promise<AdminTerm> {
    const [rec, ctx] = await Promise.all([this.live(id), this.ctx()]);
    const [meanings, graph, savedCount] = await Promise.all([
      this.deps.terms.meaningsOf(id),
      this.deps.graph.load([id]),
      this.deps.terms.savedCount(id),
    ]);
    const node = graph.get(id);
    const { errors, warnings } = node
      ? termIssues(node.data, { languages: ctx.map, activeCodes: ctx.activeCodes })
      : { errors: [], warnings: [] };
    return {
      termId: rec.id,
      lang: rec.lang,
      text: rec.text,
      isCard: rec.isCard,
      awaitingApproval: rec.awaitingApproval,
      inSampleSet: rec.inSampleSet,
      topicIds: rec.topicIds,
      topics: rec.topicSlugs,
      literal: rec.literal,
      literalSameAsTranslation: rec.literalSameAsTranslation,
      meanings: meanings.map((m): AdminMeaning => ({
        meaningId: m.meaningId,
        version: m.version,
        glosses: m.glosses,
        terms: m.terms,
        hints: m.hints,
        otherSynonyms: m.otherSynonyms,
      })),
      version: rec.version,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      savedCount,
      warnings: [...errors, ...warnings],
      playableTargets: node ? playableTargets(node.data, ctx.codes) : [],
    };
  }

  async list(filter: AdminTermListFilter): Promise<AdminTermListResponse> {
    const ctx = await this.ctx();
    const { cursor: rawCursor, ...rest } = filter;
    const cursor = decodeListCursor(rawCursor);
    const { rows, total } = await this.deps.terms.list(
      rest,
      cursor,
      ADMIN_PAGE_SIZE + 1,
      ctx.codes,
    );
    const page = rows.slice(0, ADMIN_PAGE_SIZE);
    const last = page[page.length - 1];
    return {
      terms: page.map((r) => ({
        termId: r.id,
        text: r.text,
        lang: r.lang,
        dir: ctx.map[r.lang]?.dir ?? 'ltr',
        isCard: r.isCard,
        awaitingApproval: r.awaitingApproval,
        inSampleSet: r.inSampleSet,
        multipleMeanings: r.meaningCount > 1,
        topics: r.topics,
        translationCounts: r.translationCounts,
        glossLangs: r.glossLangs,
        hintCount: r.hintCount,
        savedCount: r.savedCount,
        updatedAt: r.updatedAt,
      })),
      nextCursor:
        rows.length > ADMIN_PAGE_SIZE && last
          ? encodeCursor({ k: last.sortKey, id: last.id })
          : null,
      total,
      pageSize: ADMIN_PAGE_SIZE,
    };
  }

  /** A term by text and its meanings (the "Is it one of these?" guard), or null. */
  async lookup(lang: string, text: string) {
    const id = await this.deps.terms.findDuplicate(lang, normalize(text));
    if (!id) return null;
    const meanings = await this.deps.terms.meaningsOf(id);
    return {
      termId: id,
      meanings: meanings.map((m) => ({
        meaningId: m.meaningId,
        glosses: m.glosses,
        terms: m.terms.map((t) => ({ lang: t.lang, text: t.text })),
      })),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Term changes
  // -------------------------------------------------------------------------------------------

  /** Finds a live term by text, or prepares a new one (Card: No) — for translations and synonyms. */
  private async findOrNew(
    lang: string,
    text: string,
    ctx: Ctx,
    actor: Actor,
    now: number,
    statements: SQL[],
    created: { id: string; lang: string; text: string }[],
  ): Promise<string> {
    const { value, errors } = validateTermFields({ lang, text }, { languages: ctx.map });
    if (errors.length > 0) throw issuesError(errors);
    const existing = await this.deps.terms.findDuplicate(value.lang, normalize(value.text));
    if (existing) return existing;
    const dup = created.find(
      (c) => c.lang === value.lang && normalize(c.text) === normalize(value.text),
    );
    if (dup) return dup.id;
    const id = this.newId();
    statements.push(
      insertTerm(
        {
          id,
          lang: value.lang,
          text: value.text,
          isCard: false,
          awaitingApproval: false,
          inSampleSet: false,
          literal: {},
          literalSameAsTranslation: [],
          createdBy: actor?.userId ?? null,
        },
        now,
      ),
    );
    created.push({ id, lang: value.lang, text: value.text });
    return id;
  }

  /**
   * A new meaning on the term with its content (quick add's first meaning, or one added in the
   * editor, D-148): the meaning, its glosses, the term's link with its lists, and its terms (found
   * or created, Card: No; the same text twice is linked once). Pushes the statements; validates
   * first, so nothing is pushed when something is wrong.
   */
  private async newMeaning(
    termId: string,
    meaningId: string,
    content: NewMeaning,
    positions: { inTerm?: number; inMeaning?: number },
    ctx: Ctx,
    actor: Actor,
    now: number,
    out: {
      statements: SQL[];
      created: { id: string; lang: string; text: string }[];
      affected: string[];
    },
  ): Promise<void> {
    const glosses = validateGlosses(content.glosses ?? {}, { languages: ctx.map });
    const lists = validateTermMeaningLists(content);
    const issues = [...glosses.errors, ...lists.errors];
    if (issues.length > 0) throw issuesError(issues);
    const statements: SQL[] = [
      insertMeaning(meaningId, now),
      ...setGlosses(meaningId, glosses.set, []),
      insertLink(termId, meaningId, lists.value, positions),
    ];
    const linked = new Set<string>([termId]);
    for (const [lang, texts] of Object.entries(content.translations ?? {})) {
      for (const text of texts) {
        if (!text.trim()) continue;
        const other = await this.findOrNew(lang, text, ctx, actor, now, statements, out.created);
        if (linked.has(other)) continue;
        linked.add(other);
        statements.push(insertLink(other, meaningId));
        out.affected.push(other);
      }
    }
    out.statements.push(...statements);
  }

  /** Quick add (FR-A11): the term, its topics and optionally its first meaning. */
  async create(input: AdminTermCreate, actor: Actor): Promise<AdminTerm> {
    const ctx = await this.ctx();
    const now = this.now();
    const { value, errors } = validateTermFields(input, { languages: ctx.map });
    if (errors.length > 0) throw issuesError(errors);
    const topicIds = (await this.checkTopics(input.topicIds)) ?? [];
    const dup = await this.deps.terms.findDuplicate(value.lang, normalize(value.text));
    if (dup) throw duplicateError(dup);

    const id = this.newId();
    const statements: SQL[] = [
      insertTerm(
        {
          id,
          ...value,
          isCard: input.isCard ?? true,
          awaitingApproval: false,
          inSampleSet: input.inSampleSet ?? false,
          createdBy: actor?.userId ?? null,
        },
        now,
      ),
    ];
    if (topicIds.length > 0) statements.push(linkTopics(id, topicIds));
    const created: { id: string; lang: string; text: string }[] = [];
    const affected = [id];
    let meaningId: string | null = null;
    const first = input.firstMeaning;
    if (first) {
      meaningId = this.newId();
      await this.newMeaning(id, meaningId, first, { inTerm: 1, inMeaning: 1 }, ctx, actor, now, {
        statements,
        created,
        affected,
      });
    }
    statements.push(
      auditInsert(
        {
          actor,
          action: 'term.create',
          entityType: 'term',
          entityId: id,
          details: {
            after: {
              ...value,
              isCard: input.isCard ?? true,
              inSampleSet: input.inSampleSet ?? false,
              topicIds,
            },
            ...(meaningId ? { firstMeaning: { meaningId, ...first } } : {}),
            ...(created.length > 0 ? { createdTranslations: created } : {}),
          },
        },
        now,
      ),
    );
    try {
      await this.commit(statements, affected);
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicateError();
      throw e;
    }
    return this.get(id);
  }

  /** PATCH with optimistic concurrency (FR-A13). `lang` never changes. */
  async update(id: string, patch: AdminTermPatch, actor: Actor): Promise<AdminTerm> {
    const [rec, ctx] = await Promise.all([this.live(id), this.ctx()]);
    if (rec.version !== patch.version) throw staleError();
    const { value, errors } = validateTermFields(
      {
        lang: rec.lang,
        text: patch.text ?? rec.text,
        literal: patch.literal ?? rec.literal,
        literalSameAsTranslation: patch.literalSameAsTranslation ?? rec.literalSameAsTranslation,
      },
      { languages: ctx.map },
    );
    if (errors.length > 0) throw issuesError(errors);
    const topicIds = await this.checkTopics(patch.topicIds);
    const newlySame = value.literalSameAsTranslation.filter(
      (l) => !rec.literalSameAsTranslation.includes(l),
    );
    if (newlySame.length > 0) {
      // "Same as the translation" needs exactly one translation in that language (D-133).
      const node = (await this.deps.graph.load([id])).get(id);
      const issues: TermIssue[] = [];
      for (const lang of newlySame) {
        const n = node ? translationCount(node.data, lang) : 0;
        if (n !== 1) {
          issues.push({
            path: `literalSameAsTranslation.${lang}`,
            code: 'SAME_AS_TRANSLATION',
            message:
              n === 0
                ? '"Same as the translation" needs a translation in that language'
                : '"Same as the translation" needs exactly one translation in that language',
          });
        }
      }
      if (issues.length > 0) throw issuesError(issues);
    }

    const changes: Record<string, unknown> = {};
    const audit: Record<string, { before: unknown; after: unknown }> = {};
    const columns: SQL[] = [];
    const change = (
      field: string,
      column: SQL,
      before: unknown,
      after: unknown,
      dbValue: unknown,
    ) => {
      if (same(before, after)) return;
      changes[field] = after;
      audit[field] = { before, after };
      columns.push(sql`${column} = ${dbValue}`);
    };
    change('text', sql`text`, rec.text, value.text, value.text);
    if (changes.text !== undefined) columns.push(sql`normalized_text = ${normalize(value.text)}`);
    change('literal', sql`literal`, rec.literal, value.literal, JSON.stringify(value.literal));
    change(
      'literalSameAsTranslation',
      sql`literal_same_as_translation`,
      rec.literalSameAsTranslation,
      value.literalSameAsTranslation,
      JSON.stringify(value.literalSameAsTranslation),
    );
    if (patch.isCard !== undefined)
      change('isCard', sql`is_card`, rec.isCard, patch.isCard, patch.isCard ? 1 : 0);
    if (patch.inSampleSet !== undefined) {
      change(
        'inSampleSet',
        sql`in_sample_set`,
        rec.inSampleSet,
        patch.inSampleSet,
        patch.inSampleSet ? 1 : 0,
      );
    }
    const topicsChanged = topicIds !== undefined && !same(topicIds, rec.topicIds);
    if (topicsChanged) audit.topicIds = { before: rec.topicIds, after: topicIds };
    if (Object.keys(audit).length === 0) return this.get(id);

    if (changes.text !== undefined) {
      const dup = await this.deps.terms.findDuplicate(rec.lang, normalize(value.text), id);
      if (dup) throw duplicateError(dup);
    }
    const now = this.now();
    const current = sql`EXISTS (SELECT 1 FROM terms WHERE id = ${id} AND version = ${patch.version} AND deleted_at IS NULL)`;
    const statements: SQL[] = [];
    if (topicsChanged) {
      statements.push(sql`DELETE FROM term_topics WHERE term_id = ${id} AND ${current}`);
      if (topicIds.length > 0) statements.push(linkTopics(id, topicIds, current));
    }
    statements.push(
      sql`UPDATE terms SET ${sql.join([...columns, sql`version = version + 1`, sql`updated_at = ${now}`], sql`, `)}
          WHERE id = ${id} AND version = ${patch.version} AND deleted_at IS NULL`,
      auditInsert(
        {
          actor,
          action: 'term.update',
          entityType: 'term',
          entityId: id,
          details: { changes: audit },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    );
    // A new text shows on the cards of the terms that share its meanings.
    const affected = changes.text !== undefined ? await this.deps.graph.related([id]) : [id];
    let results;
    try {
      results = await this.commit(statements, affected);
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicateError();
      throw e;
    }
    const updateResult = results[statements.length - 2];
    if ((updateResult?.meta.changes ?? 0) === 0) throw staleError();
    return this.get(id);
  }

  /** Approves the term and the awaiting terms linked to it through its meanings (FR-A10b). */
  async approve(id: string, actor: Actor): Promise<AdminTerm> {
    const rec = await this.live(id);
    const linked = await this.deps.terms.awaitingLinkedTo(id);
    const toApprove = [...new Set([...(rec.awaitingApproval ? [id] : []), ...linked])];
    if (toApprove.length === 0) return this.get(id);
    const now = this.now();
    await this.commit(
      [
        sql`UPDATE terms SET awaiting_approval = 0, version = version + 1, updated_at = ${now}
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(toApprove)}))`,
        auditInsert(
          {
            actor,
            action: 'term.approve',
            entityType: 'term',
            entityId: id,
            details: { approved: toApprove },
          },
          now,
        ),
      ],
      toApprove,
    );
    return this.get(id);
  }

  /** Adds or removes a topic on many terms (FR-A10a). */
  async bulkTopics(
    termIds: readonly string[],
    op: { add?: number | undefined; remove?: number | undefined },
    actor: Actor,
  ): Promise<BulkTopicsResponse> {
    const topicId = (op.add ?? op.remove) as number;
    const topics = await this.deps.topics.listAll();
    const topic = topics.find((t) => t.id === topicId);
    if (!topic) throw new ValidationError('Unknown topic');
    const live = await this.deps.terms.liveIds([...new Set(termIds)]);
    const { inTopic, inPartner } = await this.deps.terms.topicMembership(
      [...live],
      topicId,
      topic.excludesTopicId,
    );
    const changed: string[] = [];
    let skipped = 0;
    for (const id of live) {
      if (op.add !== undefined) {
        if (inTopic.has(id)) continue;
        if (inPartner.has(id)) {
          skipped++;
          continue;
        }
        changed.push(id);
      } else if (inTopic.has(id)) changed.push(id);
    }
    if (changed.length > 0) {
      const now = this.now();
      const list = JSON.stringify(changed);
      await this.commit(
        [
          op.add !== undefined
            ? sql`INSERT OR IGNORE INTO term_topics (term_id, topic_id)
                  SELECT value, ${topicId} FROM json_each(${list})`
            : sql`DELETE FROM term_topics WHERE topic_id = ${topicId}
                  AND term_id IN (SELECT value FROM json_each(${list}))`,
          sql`UPDATE terms SET version = version + 1, updated_at = ${now}
              WHERE id IN (SELECT value FROM json_each(${list}))`,
          auditInsert(
            {
              actor,
              action: 'term.topics',
              entityType: 'topic',
              entityId: String(topicId),
              details: { [op.add !== undefined ? 'added' : 'removed']: changed, skipped },
            },
            now,
          ),
        ],
        changed,
      );
    }
    return { changed: changed.length, unchanged: live.size - changed.length - skipped, skipped };
  }

  // -------------------------------------------------------------------------------------------
  // Meanings
  // -------------------------------------------------------------------------------------------

  /**
   * The term joins an existing meaning (`meaningId`), or gets a new meaning with its content, saved
   * in one step (D-148). A new meaning needs a gloss (any language, D-153) or a translation into
   * another language, so no meaning that no card can show is saved; it goes last.
   */
  async addMeaning(
    termId: string,
    meaningId: string | undefined,
    actor: Actor,
    content?: NewMeaning,
  ): Promise<AdminTerm> {
    const rec = await this.live(termId);
    if ((meaningId === undefined) === (content === undefined)) {
      throw new ValidationError('Either an existing meaning or a new meaning with its content');
    }
    const now = this.now();
    const affected = [termId];
    const statements: SQL[] = [];
    const created: { id: string; lang: string; text: string }[] = [];
    let id: string;
    if (meaningId) {
      id = meaningId;
      if (!(await this.deps.terms.meaning(id))) throw new NotFoundError('Meaning not found');
      if (await this.deps.terms.isLinked(termId, id)) return this.get(termId);
      affected.push(...(await this.deps.graph.termsOfMeanings([id])));
      statements.push(insertLink(termId, id));
    } else {
      // Something a card can show: a gloss in any language (the own one makes a gloss card,
      // D-153), or a translation in another language.
      const other = (code: string) => code.trim().toLowerCase() !== rec.lang;
      const playable =
        Object.values(content?.glosses ?? {}).some((text) => text.trim()) ||
        Object.entries(content?.translations ?? {}).some(
          ([code, texts]) => other(code) && texts.some((t) => t.trim()),
        );
      if (!playable) {
        const message = 'A new meaning needs a gloss, or a translation into another language';
        throw new ValidationError(message, [{ path: 'meaning', message }]);
      }
      id = this.newId();
      await this.newMeaning(termId, id, content!, {}, await this.ctx(), actor, now, {
        statements,
        created,
        affected,
      });
    }
    statements.push(
      bumpTerm(termId, now),
      auditInsert(
        {
          actor,
          action: meaningId ? 'meaning.link' : 'meaning.create',
          entityType: 'term',
          entityId: termId,
          details: {
            meaningId: id,
            ...(content ? { meaning: content } : {}),
            ...(created.length > 0 ? { createdTerms: created } : {}),
          },
        },
        now,
      ),
    );
    await this.commit(statements, affected);
    return this.get(termId);
  }

  /** Takes a meaning off the term; the meaning is deleted when no term uses it any more. */
  async removeMeaning(termId: string, meaningId: string, actor: Actor): Promise<AdminTerm> {
    await this.live(termId);
    if (!(await this.deps.terms.isLinked(termId, meaningId)))
      throw new NotFoundError('Meaning not found');
    const affected = await this.deps.graph.termsOfMeanings([meaningId]);
    const now = this.now();
    await this.commit(
      [
        deleteLink(termId, meaningId),
        deleteOrphanMeanings([meaningId]),
        bumpTerm(termId, now),
        auditInsert(
          {
            actor,
            action: 'meaning.unlink',
            entityType: 'term',
            entityId: termId,
            details: { meaningId },
          },
          now,
        ),
      ],
      [termId, ...affected],
    );
    return this.get(termId);
  }

  /** The order of the term's meanings (all of them, once each). */
  async orderMeanings(
    termId: string,
    meaningIds: readonly string[],
    actor: Actor,
  ): Promise<AdminTerm> {
    await this.live(termId);
    const current = await this.deps.terms.meaningIdsOf(termId);
    if (meaningIds.length !== current.length || !current.every((m) => meaningIds.includes(m))) {
      throw new ValidationError("The order must list each of the term's meanings once");
    }
    const now = this.now();
    await this.commit(
      [
        ...meaningIds.map(
          (m, i) =>
            sql`UPDATE term_meanings SET position_in_term = ${i + 1} WHERE term_id = ${termId} AND meaning_id = ${m}`,
        ),
        bumpTerm(termId, now),
        auditInsert(
          {
            actor,
            action: 'meaning.order',
            entityType: 'term',
            entityId: termId,
            details: { meaningIds },
          },
          now,
        ),
      ],
      [termId],
    );
    return this.get(termId);
  }

  /** The term's hints and other synonyms in one meaning (with the term's version). */
  async patchTermMeaning(
    termId: string,
    meaningId: string,
    input: { version: number; hints?: string[] | undefined; otherSynonyms?: string[] | undefined },
    actor: Actor,
  ): Promise<AdminTerm> {
    const rec = await this.live(termId);
    if (rec.version !== input.version) throw staleError();
    const meanings = await this.deps.terms.meaningsOf(termId);
    const link = meanings.find((m) => m.meaningId === meaningId);
    if (!link) throw new NotFoundError('Meaning not found');
    const { value, errors } = validateTermMeaningLists({
      hints: input.hints ?? link.hints,
      otherSynonyms: input.otherSynonyms ?? link.otherSynonyms,
    });
    if (errors.length > 0) throw issuesError(errors);
    const now = this.now();
    const current = sql`EXISTS (SELECT 1 FROM terms WHERE id = ${termId} AND version = ${input.version} AND deleted_at IS NULL)`;
    const statements: SQL[] = [
      sql`UPDATE term_meanings SET hints = ${JSON.stringify(value.hints)}, other_synonyms = ${JSON.stringify(value.otherSynonyms)}
          WHERE term_id = ${termId} AND meaning_id = ${meaningId} AND ${current}`,
      bumpTerm(termId, now, input.version),
      auditInsert(
        {
          actor,
          action: 'term.update',
          entityType: 'term',
          entityId: termId,
          details: {
            meaningId,
            changes: {
              hints: { before: link.hints, after: value.hints },
              otherSynonyms: { before: link.otherSynonyms, after: value.otherSynonyms },
            },
          },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ];
    const results = await this.commit(statements, [termId]);
    if ((results[1]?.meta.changes ?? 0) === 0) throw staleError();
    return this.get(termId);
  }

  /** A meaning's glosses (with the meaning's version). Returns the terms on it. */
  async patchMeaning(
    meaningId: string,
    input: { version: number; glosses: Record<string, string | null> },
    actor: Actor,
  ): Promise<{ termIds: string[] }> {
    const meaning = await this.deps.terms.meaning(meaningId);
    if (!meaning) throw new NotFoundError('Meaning not found');
    if (meaning.version !== input.version) {
      throw new ConflictError(
        'This meaning was changed by someone else. Your last change was not saved.',
        {
          reason: 'stale',
        },
      );
    }
    const ctx = await this.ctx();
    const { set, remove, errors } = validateGlosses(input.glosses, {
      languages: ctx.map,
    });
    if (errors.length > 0) throw issuesError(errors);
    const termIds = await this.deps.graph.termsOfMeanings([meaningId]);
    const now = this.now();
    const current = sql`EXISTS (SELECT 1 FROM meanings WHERE id = ${meaningId} AND version = ${input.version})`;
    await this.commit(
      [
        ...setGlosses(meaningId, set, remove, current),
        bumpMeaning(meaningId, now, input.version),
        auditInsert(
          {
            actor,
            action: 'meaning.update',
            entityType: 'meaning',
            entityId: meaningId,
            details: { glosses: input.glosses },
          },
          now,
          AFTER_ONE_CHANGE,
        ),
      ],
      termIds,
    );
    return { termIds };
  }

  /** Finds the term (or creates it, Card: No) and adds it to the meaning. */
  async addMeaningTerm(
    meaningId: string,
    input: { lang: string; text: string },
    actor: Actor,
  ): Promise<{ termId: string; created: boolean }> {
    if (!(await this.deps.terms.meaning(meaningId))) throw new NotFoundError('Meaning not found');
    const ctx = await this.ctx();
    const now = this.now();
    const statements: SQL[] = [];
    const created: { id: string; lang: string; text: string }[] = [];
    const termId = await this.findOrNew(
      input.lang,
      input.text,
      ctx,
      actor,
      now,
      statements,
      created,
    );
    if (created.length === 0 && (await this.deps.terms.isLinked(termId, meaningId))) {
      return { termId, created: false };
    }
    const affected = await this.deps.graph.termsOfMeanings([meaningId]);
    statements.push(
      insertLink(termId, meaningId),
      bumpMeaning(meaningId, now),
      auditInsert(
        {
          actor,
          action: 'meaning.add_term',
          entityType: 'meaning',
          entityId: meaningId,
          details: { termId, lang: input.lang, text: input.text, created: created.length > 0 },
        },
        now,
      ),
    );
    await this.commit(statements, [termId, ...affected]);
    return { termId, created: created.length > 0 };
  }

  /** Takes a term off a meaning (the term stays). */
  async removeMeaningTerm(meaningId: string, termId: string, actor: Actor): Promise<void> {
    if (!(await this.deps.terms.isLinked(termId, meaningId)))
      throw new NotFoundError('Term not on this meaning');
    const affected = await this.deps.graph.termsOfMeanings([meaningId]);
    const now = this.now();
    await this.commit(
      [
        deleteLink(termId, meaningId),
        deleteOrphanMeanings([meaningId]),
        bumpMeaning(meaningId, now),
        bumpTerm(termId, now),
        auditInsert(
          {
            actor,
            action: 'meaning.remove_term',
            entityType: 'meaning',
            entityId: meaningId,
            details: { termId },
          },
          now,
        ),
      ],
      affected,
    );
  }

  /** The order of one language's terms on a meaning (all of them, once each). */
  async orderMeaningTerms(
    meaningId: string,
    lang: string,
    termIds: readonly string[],
    actor: Actor,
  ): Promise<void> {
    const current = await this.deps.terms.meaningTermsIn(meaningId, lang);
    if (termIds.length !== current.length || !current.every((t) => termIds.includes(t))) {
      throw new ValidationError(
        "The order must list each of the meaning's terms in that language once",
      );
    }
    const now = this.now();
    await this.commit(
      [
        ...termIds.map(
          (t, i) =>
            sql`UPDATE term_meanings SET position_in_meaning = ${i + 1} WHERE meaning_id = ${meaningId} AND term_id = ${t}`,
        ),
        bumpMeaning(meaningId, now),
        auditInsert(
          {
            actor,
            action: 'meaning.order_terms',
            entityType: 'meaning',
            entityId: meaningId,
            details: { lang, termIds },
          },
          now,
        ),
      ],
      await this.deps.graph.termsOfMeanings([meaningId]),
    );
  }

  // -------------------------------------------------------------------------------------------
  // Trash (FR-A20–24)
  // -------------------------------------------------------------------------------------------

  async trash(id: string, actor: Actor): Promise<void> {
    const rec = await this.live(id);
    const [meanings, affected] = await Promise.all([
      this.deps.terms.meaningsOf(id),
      this.deps.graph.related([id]),
    ]);
    const now = this.now();
    const results = await this.commit(
      [
        sql`UPDATE terms SET deleted_at = ${now}, deleted_by = ${actor?.userId ?? null},
              version = version + 1, updated_at = ${now}
            WHERE id = ${id} AND version = ${rec.version} AND deleted_at IS NULL`,
        auditInsert(
          {
            actor,
            action: 'term.trash',
            entityType: 'term',
            entityId: id,
            details: { snapshot: termSnapshot(rec, meanings) },
          },
          now,
          AFTER_ONE_CHANGE,
        ),
      ],
      affected,
    );
    if ((results[0]?.meta.changes ?? 0) === 0) throw staleError();
  }

  async listTrash(): Promise<{ terms: TrashTerm[]; retentionHours: number }> {
    const [rows, settings, ctx] = await Promise.all([
      this.deps.terms.listTrash(500),
      this.deps.settings.get(),
      this.ctx(),
    ]);
    const retentionHours = settings['trash.retentionHours'];
    return {
      retentionHours,
      terms: rows.map((r) => ({
        termId: r.id,
        text: r.text,
        lang: r.lang,
        dir: ctx.map[r.lang]?.dir ?? 'ltr',
        deletedAt: r.deletedAt,
        deletedBy: r.deletedBy,
        purgeAt: r.deletedAt + retentionHours * HOUR,
      })),
    };
  }

  private async trashed(id: string): Promise<TermRecord> {
    const rec = await this.deps.terms.get(id);
    if (!rec || rec.deletedAt === null) throw new NotFoundError('Term not found in Trash');
    return rec;
  }

  /** FR-A21: blocked while a duplicate exists; links, known marks and saved cards come back. */
  async restore(id: string, actor: Actor): Promise<void> {
    const rec = await this.trashed(id);
    const dup = await this.deps.terms.findDuplicate(rec.lang, rec.normalizedText);
    if (dup) {
      throw new ConflictError(
        'Restore is blocked: another term with the same text now exists in this language. Delete or rename it first.',
        { reason: 'duplicate', termId: dup },
      );
    }
    const meanings = await this.deps.terms.meaningsOf(id);
    const now = this.now();
    let results;
    try {
      results = await this.commit(
        [
          sql`UPDATE terms SET deleted_at = NULL, deleted_by = NULL, version = version + 1, updated_at = ${now}
              WHERE id = ${id} AND version = ${rec.version} AND deleted_at IS NOT NULL`,
          auditInsert(
            {
              actor,
              action: 'term.restore',
              entityType: 'term',
              entityId: id,
              details: { snapshot: termSnapshot(rec, meanings) },
            },
            now,
            AFTER_ONE_CHANGE,
          ),
        ],
        await this.deps.graph.related([id]),
      );
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicateError();
      throw e;
    }
    if ((results[0]?.meta.changes ?? 0) === 0) throw staleError();
  }

  private async purgeStatements(rec: TermRecord, actor: Actor, now: number, auto: boolean) {
    const [meanings, related] = await Promise.all([
      this.deps.terms.meaningsOf(rec.id),
      this.deps.graph.related([rec.id]),
    ]);
    // Cascades to links, topics, known marks, saved cards and derived rows (FR-A23).
    const statements: SQL[] = [
      sql`DELETE FROM terms WHERE id = ${rec.id} AND version = ${rec.version} AND deleted_at IS NOT NULL`,
      auditInsert(
        {
          actor,
          action: 'term.purge',
          entityType: 'term',
          entityId: rec.id,
          details: { snapshot: termSnapshot(rec, meanings), ...(auto ? { auto: true } : {}) },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ];
    if (meanings.length > 0)
      statements.push(deleteOrphanMeanings(meanings.map((m) => m.meaningId)));
    return { statements, affected: related.filter((t) => t !== rec.id) };
  }

  /** FR-A22: permanent delete. */
  async purge(id: string, actor: Actor): Promise<void> {
    const rec = await this.trashed(id);
    const now = this.now();
    const { statements, affected } = await this.purgeStatements(rec, actor, now, false);
    const results = await this.commit(statements, affected);
    if ((results[0]?.meta.changes ?? 0) === 0) throw staleError();
  }

  /** FR-A23: the hourly cron purges terms older than `trash.retentionHours`. */
  async purgeExpired(): Promise<number> {
    const now = this.now();
    const hours = (await this.deps.settings.get())['trash.retentionHours'];
    const expired = await this.deps.terms.expiredTrash(now - hours * HOUR, PURGE_BATCH);
    let purged = 0;
    for (const rec of expired) {
      const { statements, affected } = await this.purgeStatements(rec, null, now, true);
      const results = await this.commit(statements, affected);
      if ((results[0]?.meta.changes ?? 0) > 0) purged++;
    }
    return purged;
  }
}
