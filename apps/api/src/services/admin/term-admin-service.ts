import {
  ADMIN_PAGE_SIZE,
  type AdminMeaning,
  type AdminTerm,
  type AdminTermCreate,
  type AdminTermListFilter,
  type AdminTermListResponse,
  type AdminTermPatch,
  type AdminTermSave,
  type BulkTopicsResponse,
  type NewMeaning,
  type TermMeaningsBrief,
  type TrashTerm,
} from '@myvocab/contracts';
import {
  hasVowels,
  lettersKey,
  normalize,
  playableTargets,
  sameLettersNeed,
  termIssues,
  toLanguageMap,
  translationCount,
  validateGlosses,
  validateTermFields,
  validateTermMeaningLists,
  type LanguageMap,
  type SameLettersNeed,
  type TermData,
  type TermIssue,
} from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert } from '../../db/batch';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import { deleteQuickTerm } from '../../repositories/d1/quick-terms';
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
  type MeaningMember,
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
/**
 * The same letters as other terms, against the rule that one set of letters is either one term
 * without vowels or only terms with vowels (D-269). `terms` are the ones the message names.
 */
const sameLettersMessage = (need: SameLettersNeed, terms: readonly { text: string }[]) => {
  // Each name keeps its own direction, so a Hebrew name doesn't scramble an English sentence.
  const names = terms.map((t) => `“\u2068${t.text}\u2069”`).join(', ');
  return need === 'vowels-here'
    ? `Same letters as ${names}, which ${terms.length > 1 ? 'have' : 'has'} vowels: write this one with vowels too`
    : `${names} has the same letters without vowels: add vowels to it first`;
};
const sameLettersError = (need: SameLettersNeed, terms: readonly { id: string; text: string }[]) =>
  new ConflictError(sameLettersMessage(need, terms), {
    reason: 'same-letters',
    need,
    terms: terms.map((t) => ({ termId: t.id, text: t.text })),
  });
/** The terms a same-letters refusal names: those with vowels, or the one without. */
const namedBy = <T extends { text: string }>(need: SameLettersNeed, others: readonly T[]) =>
  need === 'vowels-here' ? others : others.filter((o) => !hasVowels(o.text));
const staleError = () =>
  new ConflictError('This term was changed by someone else. Your last change was not saved.', {
    reason: 'stale',
  });
/** The built-in "Other" holds the terms with no topic: no term is added to it by hand (D-298). */
const builtinTopicError = (name: string, path?: string) => {
  const message = `“${name}” fills itself with the terms that have no topic`;
  return new ValidationError(message, path ? [{ path, message }] : undefined);
};
const staleMeaningError = () =>
  new ConflictError('This meaning was changed by someone else. Your last change was not saved.', {
    reason: 'stale',
  });
const isUniqueViolation = (e: unknown) =>
  String((e as Error)?.message ?? e).includes('UNIQUE constraint failed');
/** A save's first statement refused: the term or a meaning has another version now (see `save`). */
const isVersionRefusal = (e: unknown) =>
  String((e as Error)?.message ?? e).includes('NOT NULL constraint failed: terms.version');
/** Issues of one part of a bigger input, with that part's place in front of their paths. */
const under = (prefix: string, issues: readonly TermIssue[]): TermIssue[] =>
  issues.map((issue) => ({ ...issue, path: `${prefix}.${issue.path}` }));
/**
 * Something a card can show: a gloss in any language (the own one makes a gloss card, D-153), or a
 * translation into another language.
 */
const hasCardContent = (content: NewMeaning, own: string) =>
  Object.values(content.glosses ?? {}).some((text) => text.trim()) ||
  Object.entries(content.translations ?? {}).some(
    ([code, texts]) => code.trim().toLowerCase() !== own && texts.some((t) => t.trim()),
  );
const NEEDS_CONTENT = 'A new meaning needs a gloss, or a translation into another language';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The full JSON snapshot kept in the audit log for trash / restore / purge (FR-A24). */
/** Each changed gloss with its old text, so the audit can bring it back (D-287). */
function glossChanges(
  before: Record<string, string>,
  set: Record<string, string>,
  remove: readonly string[],
): Record<string, { before: string | null; after: string | null }> {
  return Object.fromEntries([
    ...Object.entries(set).map(([code, text]) => [
      code,
      { before: before[code] ?? null, after: text },
    ]),
    ...remove.map((code) => [code, { before: before[code] ?? null, after: null }]),
  ]);
}

/** A term taken off a meaning, with the hints and other synonyms it had there (D-287). */
function removedTerm(members: readonly MeaningMember[], termId: string) {
  const t = members.find((m) => m.termId === termId);
  return t
    ? { termId, lang: t.lang, text: t.text, hints: t.hints, otherSynonyms: t.otherSynonyms }
    : { termId };
}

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

  /**
   * A term's text may be given (a new term, or a new text for `exceptId`): refused when another
   * term has the same identity, or the same letters against the rule of D-269.
   */
  private async checkIdentity(lang: string, text: string, exceptId?: string): Promise<void> {
    const others = await this.deps.terms.sameLetters(lang, text, exceptId);
    const dup = others.find((o) => normalize(o.text) === normalize(text));
    if (dup) throw duplicateError(dup.id);
    const need = sameLettersNeed(text, others);
    if (need) throw sameLettersError(need, namedBy(need, others));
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
    const builtin = unique.map((id) => byId.get(id)).find((t) => t?.builtin);
    if (builtin) throw builtinTopicError(builtin.name, 'topicIds');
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
  async lookup(lang: string, text: string): Promise<TermMeaningsBrief | null> {
    const id = await this.deps.terms.findDuplicate(lang, text);
    if (!id) return null;
    const [rec, meanings] = await Promise.all([this.live(id), this.deps.terms.meaningsOf(id)]);
    return {
      termId: id,
      lang: rec.lang,
      text: rec.text,
      isCard: rec.isCard,
      awaitingApproval: rec.awaitingApproval,
      meanings: meanings.map((m) => ({
        meaningId: m.meaningId,
        glosses: m.glosses,
        terms: m.terms.map(({ termId, lang, text, isCard, awaitingApproval }) => ({
          termId,
          lang,
          text,
          isCard,
          awaitingApproval,
        })),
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
    /** Where the text is in the input, when it is part of a bigger one. */
    path?: string,
  ): Promise<string> {
    const { value, errors } = validateTermFields({ lang, text }, { languages: ctx.map });
    if (errors.length > 0) {
      throw issuesError(path === undefined ? errors : errors.map((e) => ({ ...e, path })));
    }
    const others = await this.deps.terms.sameLetters(value.lang, value.text);
    const existing = others.find((o) => normalize(o.text) === normalize(value.text));
    if (existing) return existing.id;
    const dup = created.find(
      (c) => c.lang === value.lang && normalize(c.text) === normalize(value.text),
    );
    if (dup) return dup.id;
    // Never a guess between terms with the same letters (D-269): the admin picks one or adds vowels.
    const alike = [
      ...others,
      ...created.filter(
        (c) => c.lang === value.lang && lettersKey(c.text) === lettersKey(value.text),
      ),
    ];
    const need = sameLettersNeed(value.text, alike);
    if (need) {
      const message = sameLettersMessage(need, namedBy(need, alike));
      throw issuesError([{ path: path ?? 'text', code: 'DUPLICATE', message }]);
    }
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
   * A new meaning on the term with its content (New term's first meaning, or one added in the
   * editor, D-148): the meaning, its glosses, the term's link with its lists, and its terms (found
   * or created, Card: No; the same text twice is linked once). Pushes the statements; validates
   * first, so nothing is pushed when something is wrong. Returns the other terms on it.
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
    /** The meaning's place in the input, when it is part of a bigger one. */
    path?: string,
  ): Promise<{ termId: string; lang: string; text: string }[]> {
    const glosses = validateGlosses(content.glosses ?? {}, { languages: ctx.map });
    const lists = validateTermMeaningLists(content);
    const issues = [...glosses.errors, ...lists.errors];
    if (issues.length > 0) throw issuesError(path === undefined ? issues : under(path, issues));
    const statements: SQL[] = [
      insertMeaning(meaningId, now),
      ...setGlosses(meaningId, glosses.set, []),
      insertLink(termId, meaningId, lists.value, positions),
    ];
    const linked = new Set<string>([termId]);
    const terms: { termId: string; lang: string; text: string }[] = [];
    for (const [lang, texts] of Object.entries(content.translations ?? {})) {
      for (const text of texts) {
        if (!text.trim()) continue;
        const other = await this.findOrNew(
          lang,
          text,
          ctx,
          actor,
          now,
          statements,
          out.created,
          path === undefined ? undefined : `${path}.terms.${lang}`,
        );
        if (linked.has(other)) continue;
        linked.add(other);
        terms.push({ termId: other, lang, text });
        statements.push(insertLink(other, meaningId));
        out.affected.push(other);
      }
    }
    out.statements.push(...statements);
    return terms;
  }

  /** New term (FR-A11): the term, its topics and optionally its first meaning. */
  async create(input: AdminTermCreate, actor: Actor): Promise<AdminTerm> {
    const ctx = await this.ctx();
    const now = this.now();
    const { value, errors } = validateTermFields(input, { languages: ctx.map });
    if (errors.length > 0) throw issuesError(errors);
    const topicIds = (await this.checkTopics(input.topicIds)) ?? [];
    await this.checkIdentity(value.lang, value.text);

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
    // Made from a quick term (D-274): it goes in the same batch, so a failed create keeps it.
    if (input.quickTermId) statements.push(deleteQuickTerm(input.quickTermId));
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
            ...(input.quickTermId ? { fromQuickTerm: input.quickTermId } : {}),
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
    if (changes.text !== undefined) {
      columns.push(sql`normalized_text = ${normalize(value.text)}`);
      columns.push(sql`letters_text = ${lettersKey(value.text)}`);
    }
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

    if (changes.text !== undefined) await this.checkIdentity(rec.lang, value.text, id);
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

  /**
   * Everything changed in the term editor, in one step or not at all (D-242): the term's own
   * fields, its meanings (edited, added, joined, taken off, put in order) and the terms on them.
   *
   * The batch's first statement raises the term's version, or sets it to NULL when the term or an
   * edited meaning has another version by then. The column is NOT NULL, so that fails, and D1 rolls
   * the whole batch back: nothing after it needs its own version check.
   */
  async save(id: string, input: AdminTermSave, actor: Actor): Promise<AdminTerm> {
    const [rec, ctx, current] = await Promise.all([
      this.live(id),
      this.ctx(),
      this.deps.terms.meaningsOf(id),
    ]);
    if (rec.version !== input.version) throw staleError();
    const currentById = new Map(current.map((m) => [m.meaningId, m]));
    const kept = input.meanings.flatMap((m) => ('meaningId' in m ? [m.meaningId] : []));
    const joined = input.meanings.flatMap((m) => ('join' in m ? [m.join] : []));
    const listed = [...kept, ...input.removeMeanings, ...joined];
    if (new Set(listed).size !== listed.length) {
      throw new ValidationError('Each meaning can be listed only once');
    }
    if (joined.some((m) => currentById.has(m))) {
      throw new ValidationError('The term already has that meaning');
    }
    // A meaning the editor doesn't know of, or one that is gone: changed elsewhere.
    const known = new Set([...kept, ...input.removeMeanings]);
    if (known.size !== current.length || !current.every((m) => known.has(m.meaningId))) {
      throw staleError();
    }

    const fields = validateTermFields(
      {
        lang: rec.lang,
        text: input.text ?? rec.text,
        literal: input.literal ?? rec.literal,
        literalSameAsTranslation: input.literalSameAsTranslation ?? rec.literalSameAsTranslation,
      },
      { languages: ctx.map },
    );
    if (fields.errors.length > 0) throw issuesError(fields.errors);
    const value = fields.value;
    const ownKey = normalize(value.text);
    const topicIds = (await this.checkTopics(input.topicIds)) ?? rec.topicIds;

    const now = this.now();
    const statements: SQL[] = [];
    const created: { id: string; lang: string; text: string }[] = [];
    const affected = new Set<string>([id]);
    const edited: [id: string, version: number][] = [];
    const meaningsAudit: Record<string, unknown>[] = [];
    // Every term whose card shows one of the meanings this save touches.
    const members = await this.deps.terms.membersOf([
      ...joined,
      ...input.removeMeanings,
      ...input.meanings.flatMap((m) =>
        'meaningId' in m && (m.glosses || m.addTerms || m.removeTerms) ? [m.meaningId] : [],
      ),
    ]);
    const touch = (meaningId: string) => {
      for (const t of members.get(meaningId) ?? []) affected.add(t.termId);
    };

    if (input.removeMeanings.length > 0) {
      statements.push(
        ...input.removeMeanings.map((m) => deleteLink(id, m)),
        deleteOrphanMeanings(input.removeMeanings),
      );
      input.removeMeanings.forEach(touch);
    }

    // Each meaning's terms as they will be, for the rules that need the whole term.
    const final: TermData['meanings'] = [];
    const finalMeaning = (meaningId: string, terms: TermData['meanings'][number]['terms']) =>
      final.push({ meaningId, glosses: {}, terms, hints: [], otherSynonyms: [] });

    for (const [i, m] of input.meanings.entries()) {
      const path = `meanings[${i}]`;
      const inTerm = i + 1;
      if ('new' in m) {
        if (!hasCardContent(m.new, rec.lang)) {
          throw new ValidationError(NEEDS_CONTENT, [{ path, message: NEEDS_CONTENT }]);
        }
        const meaningId = this.newId();
        const others: string[] = [];
        const linked = await this.newMeaning(
          id,
          meaningId,
          m.new,
          { inTerm },
          ctx,
          actor,
          now,
          { statements, created, affected: others },
          path,
        );
        others.forEach((t) => affected.add(t));
        finalMeaning(meaningId, linked);
        meaningsAudit.push({ meaningId, created: m.new });
        continue;
      }
      if ('join' in m) {
        const terms = members.get(m.join);
        if (!terms) throw new NotFoundError('Meaning not found');
        const lists = validateTermMeaningLists(m);
        if (lists.errors.length > 0) throw issuesError(under(path, lists.errors));
        statements.push(insertLink(id, m.join, lists.value, { inTerm }));
        touch(m.join);
        finalMeaning(m.join, terms);
        meaningsAudit.push({ meaningId: m.join, joined: true, ...lists.value });
        continue;
      }

      const before = currentById.get(m.meaningId)!;
      if (m.version !== before.version) throw staleMeaningError();
      const glosses = validateGlosses(m.glosses ?? {}, { languages: ctx.map });
      const lists = validateTermMeaningLists({
        hints: m.hints ?? before.hints,
        otherSynonyms: m.otherSynonyms ?? before.otherSynonyms,
      });
      const issues = [...glosses.errors, ...lists.errors];
      if (issues.length > 0) throw issuesError(under(path, issues));
      const audit: Record<string, unknown> = {};

      // Shared with the meaning's other terms: its glosses, and which terms are on it.
      const set = Object.fromEntries(
        Object.entries(glosses.set).filter(([code, text]) => before.glosses[code] !== text),
      );
      const remove = glosses.remove.filter((code) => before.glosses[code] !== undefined);
      if (m.removeTerms?.includes(id)) {
        throw new ValidationError('To take the term off a meaning, use removeMeanings');
      }
      const terms = new Map<string, TermData['meanings'][number]['terms'][number]>(
        before.terms.map((t) => [t.termId, { termId: t.termId, lang: t.lang, text: t.text }]),
      );
      const off = new Set((m.removeTerms ?? []).filter((t) => terms.delete(t)));
      const on = new Set<string>();
      const inserts: SQL[] = [];
      for (const t of m.addTerms ?? []) {
        // Nothing typed, or the term itself (also under the name this save gives it).
        if (!t.text.trim() || (t.lang === rec.lang && normalize(t.text) === ownKey)) continue;
        const other = await this.findOrNew(
          t.lang,
          t.text,
          ctx,
          actor,
          now,
          inserts,
          created,
          `${path}.terms.${t.lang}`,
        );
        if (other === id || terms.has(other)) continue;
        terms.set(other, { termId: other, lang: t.lang, text: t.text });
        // Taken off and added again in one save: it simply stays.
        if (!off.delete(other)) on.add(other);
      }
      if (Object.keys(set).length + remove.length + off.size + on.size > 0) {
        statements.push(
          ...setGlosses(m.meaningId, set, remove),
          ...[...off].flatMap((t) => [deleteLink(t, m.meaningId), bumpTerm(t, now)]),
          ...inserts,
          ...[...on].map((t) => insertLink(t, m.meaningId)),
          bumpMeaning(m.meaningId, now),
        );
        edited.push([m.meaningId, m.version]);
        touch(m.meaningId);
        on.forEach((t) => affected.add(t));
        if (Object.keys(set).length + remove.length > 0) {
          audit.glosses = glossChanges(before.glosses, set, remove);
        }
        // What the removed terms had here goes with them: the audit keeps it (D-287).
        if (off.size > 0) audit.removedTerms = [...off].map((t) => removedTerm(before.terms, t));
        if (on.size > 0) audit.addedTerms = [...on];
      }

      // The term's own, in this meaning: its lists, and the meaning's place.
      const columns: SQL[] = [];
      if (!same(before.hints, lists.value.hints)) {
        columns.push(sql`hints = ${JSON.stringify(lists.value.hints)}`);
        audit.hints = { before: before.hints, after: lists.value.hints };
      }
      if (!same(before.otherSynonyms, lists.value.otherSynonyms)) {
        columns.push(sql`other_synonyms = ${JSON.stringify(lists.value.otherSynonyms)}`);
        audit.otherSynonyms = { before: before.otherSynonyms, after: lists.value.otherSynonyms };
      }
      if (before.positionInTerm !== inTerm) columns.push(sql`position_in_term = ${inTerm}`);
      if (columns.length > 0) {
        statements.push(
          sql`UPDATE term_meanings SET ${sql.join(columns, sql`, `)}
              WHERE term_id = ${id} AND meaning_id = ${m.meaningId}`,
        );
      }
      if (Object.keys(audit).length > 0) {
        meaningsAudit.push({ meaningId: m.meaningId, changes: audit });
      }
      finalMeaning(m.meaningId, [...terms.values()]);
    }

    // Only what this save brings is refused: an old problem doesn't block an unrelated change.
    const blocking = termIssues(
      { id, ...value, meanings: final },
      { languages: ctx.map, activeCodes: [] },
    ).errors.filter((e) => {
      if (e.path === 'meanings') return final.length > current.length;
      const sameAs = /^literalSameAsTranslation\.(.+)$/.exec(e.path);
      if (sameAs) return !rec.literalSameAsTranslation.includes(sameAs[1]!);
      const m = input.meanings[Number(/^meanings\[(\d+)\]/.exec(e.path)?.[1])];
      return m !== undefined && (!('meaningId' in m) || (m.addTerms?.length ?? 0) > 0);
    });
    if (blocking.length > 0) throw issuesError(blocking);

    const changes: Record<string, { before: unknown; after: unknown }> = {};
    const columns: SQL[] = [];
    const change = (field: string, before: unknown, after: unknown, ...set: SQL[]) => {
      if (same(before, after)) return;
      changes[field] = { before, after };
      columns.push(...set);
    };
    const isCard = input.isCard ?? rec.isCard;
    const inSampleSet = input.inSampleSet ?? rec.inSampleSet;
    change(
      'text',
      rec.text,
      value.text,
      sql`text = ${value.text}`,
      sql`normalized_text = ${ownKey}`,
      sql`letters_text = ${lettersKey(value.text)}`,
    );
    change('literal', rec.literal, value.literal, sql`literal = ${JSON.stringify(value.literal)}`);
    change(
      'literalSameAsTranslation',
      rec.literalSameAsTranslation,
      value.literalSameAsTranslation,
      sql`literal_same_as_translation = ${JSON.stringify(value.literalSameAsTranslation)}`,
    );
    change('isCard', rec.isCard, isCard, sql`is_card = ${isCard ? 1 : 0}`);
    change(
      'inSampleSet',
      rec.inSampleSet,
      inSampleSet,
      sql`in_sample_set = ${inSampleSet ? 1 : 0}`,
    );
    change('topicIds', rec.topicIds, topicIds);
    if (changes.topicIds) {
      statements.push(sql`DELETE FROM term_topics WHERE term_id = ${id}`);
      if (topicIds.length > 0) statements.push(linkTopics(id, topicIds));
    }
    if (statements.length === 0 && Object.keys(changes).length === 0) return this.get(id);

    if (changes.text) {
      await this.checkIdentity(rec.lang, value.text, id);
      // A new text shows on the cards of the terms that share its meanings.
      for (const t of await this.deps.graph.related([id])) affected.add(t);
    }
    const raiseVersion = sql`UPDATE terms SET ${sql.join(
      [
        ...columns,
        sql`updated_at = ${now}`,
        sql`version = CASE WHEN version = ${input.version} AND deleted_at IS NULL
          AND (SELECT COUNT(*) FROM json_each(${JSON.stringify(edited)}) AS j
               JOIN meanings AS m ON m.id = json_extract(j.value, '$[0]')
                AND m.version = json_extract(j.value, '$[1]')) = ${edited.length}
          AND (SELECT COUNT(*) FROM term_meanings WHERE term_id = ${id}) = ${current.length}
          THEN version + 1 END`,
      ],
      sql`, `,
    )} WHERE id = ${id}`;
    const reordered = !same(
      kept,
      current.map((m) => m.meaningId).filter((m) => kept.includes(m)),
    );
    const audit = auditInsert(
      {
        actor,
        action: 'term.update',
        entityType: 'term',
        entityId: id,
        details: {
          changes,
          ...(meaningsAudit.length > 0 ? { meanings: meaningsAudit } : {}),
          ...(input.removeMeanings.length > 0
            ? {
                removedMeanings: input.removeMeanings.map((meaningId) => {
                  const m = currentById.get(meaningId);
                  return {
                    meaningId,
                    hints: m?.hints ?? [],
                    otherSynonyms: m?.otherSynonyms ?? [],
                  };
                }),
              }
            : {}),
          ...(reordered ? { meaningOrder: final.map((m) => m.meaningId) } : {}),
          ...(created.length > 0 ? { createdTerms: created } : {}),
        },
      },
      now,
    );
    try {
      await this.commit([raiseVersion, ...statements, audit], [...affected]);
    } catch (e) {
      if (isVersionRefusal(e)) throw staleError();
      if (isUniqueViolation(e)) throw duplicateError();
      throw e;
    }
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

  /** Adds or removes a topic on many terms (FR-A10a); never the built-in "Other". */
  async bulkTopics(
    termIds: readonly string[],
    op: { add?: number | undefined; remove?: number | undefined },
    actor: Actor,
  ): Promise<BulkTopicsResponse> {
    const topicId = (op.add ?? op.remove) as number;
    const topics = await this.deps.topics.listAll();
    const topic = topics.find((t) => t.id === topicId);
    if (!topic) throw new ValidationError('Unknown topic');
    if (topic.builtin) throw builtinTopicError(topic.name);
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
      if (!hasCardContent(content!, rec.lang)) {
        throw new ValidationError(NEEDS_CONTENT, [{ path: 'meaning', message: NEEDS_CONTENT }]);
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
    const lists = await this.deps.terms.linkLists(termId, meaningId);
    if (!lists) throw new NotFoundError('Meaning not found');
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
            details: { meaningId, ...lists },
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
    if (meaning.version !== input.version) throw staleMeaningError();
    const before = await this.deps.terms.glossesOf(meaningId);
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
            details: { glosses: glossChanges(before, set, remove) },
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
    const lists = await this.deps.terms.linkLists(termId, meaningId);
    if (!lists) throw new NotFoundError('Term not on this meaning');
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
            details: { termId, ...lists },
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
    const others = await this.deps.terms.sameLetters(rec.lang, rec.text, id);
    const dup = others.find((o) => normalize(o.text) === normalize(rec.text));
    if (dup) {
      throw new ConflictError(
        'Restore is blocked: another term with the same text now exists in this language. Delete or rename it first.',
        { reason: 'duplicate', termId: dup.id },
      );
    }
    const need = sameLettersNeed(rec.text, others);
    if (need) {
      const named = namedBy(need, others);
      throw new ConflictError(`Restore is blocked. ${sameLettersMessage(need, named)}`, {
        reason: 'same-letters',
        need,
        terms: named.map((t) => ({ termId: t.id, text: t.text })),
      });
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
