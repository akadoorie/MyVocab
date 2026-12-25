import type { CardLabelsDraft, TextDir } from '@myvocab/core';
import { and, count, eq, sql, type SQL } from 'drizzle-orm';
import { AFTER_ONE_CHANGE, auditInsert, runBatch } from '../../db/batch';
import type { Db } from '../../db/client';
import { appSettings, jobStatus, topics, languages, session, user } from '../../db/schema';
import type {
  Actor,
  AdminTopicRepository,
  AdminLanguageRepository,
  AdminSettingsRepository,
  AdminUserRepository,
  AdminUserRow,
  AuditDetails,
  AuditFilter,
  AuditQueryRepository,
  AuditRow,
  TopicRow,
  TopicWithCount,
  LanguageChanges,
  LanguageUsage,
  StatsRepository,
} from '../interfaces';
import { labelColumns } from './languages';
import { likePattern } from './shared';

type Statement = SQL | { toSQL(): { sql: string; params: unknown[] } };

// ---------------------------------------------------------------------------------------------
// Topics (FR-A30)
// ---------------------------------------------------------------------------------------------

// "Other" (built in) holds the terms with no topic: it has no term_topics rows of its own.
const TOPIC_COLUMNS = sql`c.id, c.slug, c.name, c.name_he, c.is_active, c.sort_order, c.excludes_topic_id,
  c.builtin,
  CASE WHEN c.builtin = 1
    THEN (SELECT COUNT(*) FROM terms t WHERE NOT EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id))
    ELSE (SELECT COUNT(*) FROM term_topics tt WHERE tt.topic_id = c.id) END AS term_count`;

type TopicDbRow = {
  id: number;
  slug: string;
  name: string;
  name_he: string | null;
  is_active: number;
  sort_order: number;
  excludes_topic_id: number | null;
  builtin: number;
  term_count: number;
};

const toTopic = (r: TopicDbRow): TopicWithCount => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  nameHe: r.name_he,
  isActive: r.is_active === 1,
  sortOrder: r.sort_order,
  excludesTopicId: r.excludes_topic_id,
  builtin: r.builtin === 1,
  termCount: r.term_count,
});

export class D1AdminTopicRepository implements AdminTopicRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async listWithCounts(): Promise<TopicWithCount[]> {
    const rows = await this.db.all<TopicDbRow>(
      sql`SELECT ${TOPIC_COLUMNS} FROM topics AS c ORDER BY c.builtin, c.sort_order, c.name`,
    );
    return rows.map(toTopic);
  }

  async listNames(): Promise<TopicRow[]> {
    const rows = await this.db.all<Omit<TopicDbRow, 'term_count'>>(
      sql`SELECT c.id, c.slug, c.name, c.name_he, c.is_active, c.sort_order, c.excludes_topic_id,
            c.builtin
          FROM topics AS c ORDER BY c.builtin, c.sort_order, c.name`,
    );
    return rows.map((r) => {
      const { termCount: _, ...topic } = toTopic({ ...r, term_count: 0 });
      return topic;
    });
  }

  async get(id: number): Promise<TopicWithCount | null> {
    const row = await this.db.get<TopicDbRow>(
      sql`SELECT ${TOPIC_COLUMNS} FROM topics AS c WHERE c.id = ${id}`,
    );
    return row ? toTopic(row) : null;
  }

  async findBySlug(slug: string): Promise<TopicRow | null> {
    const row = await this.db.select().from(topics).where(eq(topics.slug, slug)).get();
    return row
      ? {
          id: row.id,
          slug: row.slug,
          name: row.name,
          nameHe: row.nameHe,
          isActive: row.isActive,
          sortOrder: row.sortOrder,
          excludesTopicId: row.excludesTopicId,
          builtin: row.builtin,
        }
      : null;
  }

  async create(
    input: { slug: string; name: string; nameHe: string | null; isActive: boolean },
    actor: Actor,
    now: number,
  ): Promise<number> {
    await runBatch(this.d1, [
      sql`INSERT INTO topics (slug, name, name_he, is_active, sort_order, created_at, updated_at)
          SELECT ${input.slug}, ${input.name}, ${input.nameHe}, ${input.isActive ? 1 : 0},
                 COALESCE((SELECT MAX(sort_order) FROM topics WHERE builtin = 0), 0) + 1, ${now}, ${now}`,
      auditInsert(
        {
          actor,
          action: 'topic.create',
          entityType: 'topic',
          entityId: sql`SELECT CAST(id AS TEXT) FROM topics WHERE slug = ${input.slug}`,
          details: { after: input },
        },
        now,
      ),
    ]);
    const created = await this.findBySlug(input.slug);
    if (!created) throw new Error('created topic not found');
    return created.id;
  }

  async update(
    id: number,
    changes: Partial<{ slug: string; name: string; nameHe: string | null; isActive: boolean }>,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<boolean> {
    const [result] = await runBatch(this.d1, [
      this.db
        .update(topics)
        .set({ ...changes, updatedAt: now })
        .where(eq(topics.id, id)),
      auditInsert(
        {
          actor,
          action: audit.action,
          entityType: 'topic',
          entityId: String(id),
          details: audit.details,
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  async delete(id: number, actor: Actor, audit: AuditDetails, now: number): Promise<boolean> {
    const [result] = await runBatch(this.d1, [
      sql`DELETE FROM topics WHERE id = ${id}
          AND NOT EXISTS (SELECT 1 FROM term_topics WHERE topic_id = ${id})`,
      // Its partner, if any, is free again (runs after the delete; harmless if it was blocked,
      // since then the topic still exists and keeps its pair).
      sql`UPDATE topics SET excludes_topic_id = NULL
          WHERE excludes_topic_id = ${id} AND NOT EXISTS (SELECT 1 FROM topics WHERE id = ${id})`,
      auditInsert(
        {
          actor,
          action: audit.action,
          entityType: 'topic',
          entityId: String(id),
          details: audit.details,
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  async setExclusion(
    id: number,
    partnerId: number | null,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<void> {
    const ids = partnerId === null ? [id] : [id, partnerId];
    const list = JSON.stringify(ids);
    const statements: Statement[] = [
      // Unpair both and whatever they were paired with.
      sql`UPDATE topics SET excludes_topic_id = NULL, updated_at = ${now}
          WHERE id IN (SELECT value FROM json_each(${list}))
             OR excludes_topic_id IN (SELECT value FROM json_each(${list}))`,
    ];
    if (partnerId !== null) {
      statements.push(
        sql`UPDATE topics SET excludes_topic_id = ${partnerId} WHERE id = ${id}`,
        sql`UPDATE topics SET excludes_topic_id = ${id} WHERE id = ${partnerId}`,
      );
    }
    statements.push(
      auditInsert(
        {
          actor,
          action: audit.action,
          entityType: 'topic',
          entityId: String(id),
          details: audit.details,
        },
        now,
      ),
    );
    await runBatch(this.d1, statements);
  }

  async countInBoth(a: number, b: number): Promise<number> {
    const row = await this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM term_topics x
      JOIN term_topics y ON y.term_id = x.term_id AND y.topic_id = ${b}
      JOIN terms t ON t.id = x.term_id AND t.deleted_at IS NULL
      WHERE x.topic_id = ${a}`);
    return row?.n ?? 0;
  }

  async reorder(ids: readonly number[], actor: Actor, now: number): Promise<void> {
    const statements: Statement[] = ids.map((id, index) =>
      this.db
        .update(topics)
        .set({ sortOrder: index + 1, updatedAt: now })
        .where(eq(topics.id, id)),
    );
    statements.push(
      auditInsert(
        {
          actor,
          action: 'topic.reorder',
          entityType: 'topic',
          entityId: null,
          details: { ids },
        },
        now,
      ),
    );
    await runBatch(this.d1, statements);
  }
}

// ---------------------------------------------------------------------------------------------
// Languages (FR-A35)
// ---------------------------------------------------------------------------------------------

export class D1AdminLanguageRepository implements AdminLanguageRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async create(
    input: {
      code: string;
      name: string;
      nativeName: string;
      nameHe: string;
      dir: TextDir;
      script: string;
      labels: CardLabelsDraft;
    },
    actor: Actor,
    now: number,
  ): Promise<boolean> {
    const l = input.labels;
    const [result] = await runBatch(this.d1, [
      sql`INSERT INTO languages (code, name, native_name, name_he, dir, script, is_active, sort_order,
                                 label_translation, label_translation_also_literal, label_gloss,
                                 label_literal, label_synonyms, label_no_synonyms, label_no_hints)
          SELECT ${input.code}, ${input.name}, ${input.nativeName}, ${input.nameHe}, ${input.dir}, ${input.script}, 0,
                 COALESCE((SELECT MAX(sort_order) FROM languages), 0) + 1,
                 ${l.translation}, ${l.translationAlsoLiteral}, ${l.gloss}, ${l.literal},
                 ${l.synonyms}, ${l.noSynonyms}, ${l.noHints}
          WHERE NOT EXISTS (SELECT 1 FROM languages WHERE code = ${input.code})`,
      auditInsert(
        {
          actor,
          action: 'language.create',
          entityType: 'language',
          entityId: input.code,
          details: { after: { ...input, isActive: false } },
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }

  directionCards() {
    return this.db.all<{ langSource: string; langTarget: string; cards: number }>(sql`
      SELECT s.code AS langSource, t.code AS langTarget, COALESCE(c.count, 0) AS cards
      FROM languages AS s CROSS JOIN languages AS t
      LEFT JOIN practice_counts AS c
        ON c.lang_source = s.code AND c.lang_target = t.code AND c.topic_id = 0 AND c.sample = 0
      ORDER BY s.sort_order, s.code, t.sort_order, t.code`);
  }

  async usage(code: string): Promise<LanguageUsage> {
    const row = await this.db.get<LanguageUsage>(sql`
      SELECT (SELECT COUNT(*) FROM terms WHERE lang = ${code}) AS terms,
             (SELECT COUNT(*) FROM meaning_glosses WHERE lang = ${code}) AS glosses,
             (SELECT COUNT(*) FROM terms WHERE json_extract(literal, ${`$."${code}"`}) IS NOT NULL) AS literals,
             (SELECT COUNT(*) FROM quick_terms WHERE lang = ${code}) AS quickTerms,
             (SELECT COUNT(*) FROM card_flags WHERE lang_target = ${code}) AS cardFlags,
             (SELECT COUNT(*) FROM user_known_terms WHERE lang_target = ${code}) AS known,
             (SELECT COUNT(*) FROM user_saved_cards WHERE lang_target = ${code}) AS saved`);
    return row!;
  }

  async delete(
    code: string,
    off: readonly string[],
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<boolean> {
    // Each clean-up runs only once the language is gone, so a refused delete changes nothing.
    const gone = sql`NOT EXISTS (SELECT 1 FROM languages WHERE code = ${code})`;
    const [result] = await runBatch(this.d1, [
      sql`DELETE FROM languages WHERE code = ${code} AND is_active = 0
          AND NOT EXISTS (SELECT 1 FROM terms WHERE lang = ${code})
          AND NOT EXISTS (SELECT 1 FROM meaning_glosses WHERE lang = ${code})
          AND NOT EXISTS (SELECT 1 FROM terms WHERE json_extract(literal, ${`$."${code}"`}) IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM quick_terms WHERE lang = ${code})
          AND NOT EXISTS (SELECT 1 FROM card_flags WHERE lang_target = ${code})
          AND NOT EXISTS (SELECT 1 FROM user_known_terms WHERE lang_target = ${code})
          AND NOT EXISTS (SELECT 1 FROM user_saved_cards WHERE lang_target = ${code})`,
      auditInsert(
        {
          actor,
          action: audit.action,
          entityType: 'language',
          entityId: code,
          details: audit.details,
        },
        now,
        AFTER_ONE_CHANGE,
      ),
      sql`DELETE FROM term_search_words WHERE lang = ${code} AND ${gone}`,
      sql`DELETE FROM term_cards WHERE lang_target = ${code} AND ${gone}`,
      sql`DELETE FROM practice_pool WHERE (lang_source = ${code} OR lang_target = ${code}) AND ${gone}`,
      sql`DELETE FROM practice_counts WHERE (lang_source = ${code} OR lang_target = ${code}) AND ${gone}`,
      sql`UPDATE app_settings SET value = ${JSON.stringify(off)}, updated_by = ${actor?.userId ?? null},
            updated_at = ${now}
          WHERE key = 'directions.off' AND ${gone}`,
    ]);
    return result?.meta.changes === 1;
  }

  async update(
    code: string,
    changes: LanguageChanges,
    actor: Actor,
    now: number,
  ): Promise<boolean> {
    const { labels, ...rest } = changes;
    const [result] = await runBatch(this.d1, [
      this.db
        .update(languages)
        .set({ ...rest, ...(labels ? labelColumns(labels) : {}) })
        .where(eq(languages.code, code)),
      auditInsert(
        {
          actor,
          action: 'language.update',
          entityType: 'language',
          entityId: code,
          details: changes,
        },
        now,
        AFTER_ONE_CHANGE,
      ),
    ]);
    return result?.meta.changes === 1;
  }
}

// ---------------------------------------------------------------------------------------------
// Users (FR-A40–42)
// ---------------------------------------------------------------------------------------------

type UserDbRow = {
  id: string;
  name: string;
  email: string;
  email_verified: number;
  image: string | null;
  role: string;
  banned: number;
  ban_reason: string | null;
  created_at: number;
  last_seen_at: number | null;
  saved_cards_limit: number | null;
};

const USER_COLUMNS = sql`u.id, u.name, u.email, u.email_verified, u.image, u.role, u.banned,
  u.ban_reason, u.created_at, u.saved_cards_limit,
  (SELECT MAX(s.updated_at) FROM session s WHERE s.user_id = u.id) AS last_seen_at`;

const DAY = 24 * 60 * 60 * 1000;

const toUser = (r: UserDbRow): AdminUserRow => ({
  id: r.id,
  name: r.name,
  email: r.email,
  emailVerified: r.email_verified === 1,
  image: r.image,
  role: r.role,
  banned: r.banned === 1,
  banReason: r.ban_reason,
  createdAt: r.created_at,
  // Day precision (FR-A40): sessions are refreshed at most once a day anyway.
  lastSeenAt: r.last_seen_at === null ? null : Math.floor(r.last_seen_at / DAY) * DAY,
  savedCardsLimit: r.saved_cards_limit,
});

export class D1AdminUserRepository implements AdminUserRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async get(id: string): Promise<AdminUserRow | null> {
    const row = await this.db.get<UserDbRow>(
      sql`SELECT ${USER_COLUMNS} FROM "user" AS u WHERE u.id = ${id}`,
    );
    return row ? toUser(row) : null;
  }

  async list(
    q: string | undefined,
    cursor: { createdAt: number; id: string } | null,
    limit: number,
  ): Promise<AdminUserRow[]> {
    const conds: SQL[] = [sql`1 = 1`];
    if (q) {
      const pattern = likePattern(q.toLowerCase());
      conds.push(
        sql`(lower(u.name) LIKE ${pattern} ESCAPE '\\' OR lower(u.email) LIKE ${pattern} ESCAPE '\\')`,
      );
    }
    if (cursor) {
      conds.push(
        sql`(u.created_at < ${cursor.createdAt} OR (u.created_at = ${cursor.createdAt} AND u.id < ${cursor.id}))`,
      );
    }
    const rows = await this.db.all<UserDbRow>(sql`
      SELECT ${USER_COLUMNS} FROM "user" AS u
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT ${limit}
    `);
    return rows.map(toUser);
  }

  async countActiveAdmins(): Promise<number> {
    const row = await this.db
      .select({ n: count() })
      .from(user)
      .where(and(eq(user.role, 'admin'), eq(user.banned, false)))
      .get();
    return row?.n ?? 0;
  }

  async apply(
    id: string,
    changes: {
      role?: string;
      banned?: boolean;
      banReason?: string | null;
      savedCardsLimit?: number | null;
    },
    audits: readonly AuditDetails[],
    actor: Actor,
    now: number,
  ): Promise<void> {
    const set: Record<string, unknown> = { updatedAt: new Date(now) };
    if (changes.role !== undefined) set.role = changes.role;
    if (changes.savedCardsLimit !== undefined) set.savedCardsLimit = changes.savedCardsLimit;
    if (changes.banned !== undefined) {
      set.banned = changes.banned;
      set.banReason = changes.banned ? (changes.banReason ?? null) : null;
      set.banExpires = null;
    }
    const statements: Statement[] = [this.db.update(user).set(set).where(eq(user.id, id))];
    // Banning revokes every session of that user (FR-A42).
    if (changes.banned) statements.push(this.db.delete(session).where(eq(session.userId, id)));
    for (const audit of audits) {
      statements.push(
        auditInsert(
          { actor, action: audit.action, entityType: 'user', entityId: id, details: audit.details },
          now,
        ),
      );
    }
    await runBatch(this.d1, statements);
  }
}

// ---------------------------------------------------------------------------------------------
// Settings (FR-A50), audit log (FR-A70), dashboard (FR-A1)
// ---------------------------------------------------------------------------------------------

export class D1AdminSettingsRepository implements AdminSettingsRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async write(
    values: Readonly<Record<string, unknown>>,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<void> {
    const statements: Statement[] = Object.entries(values).map(([key, value]) =>
      this.db
        .insert(appSettings)
        .values({ key, value, updatedBy: actor?.userId ?? null, updatedAt: now })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { value, updatedBy: actor?.userId ?? null, updatedAt: now },
        }),
    );
    statements.push(
      auditInsert(
        {
          actor,
          action: audit.action,
          entityType: 'settings',
          entityId: null,
          details: audit.details,
        },
        now,
      ),
    );
    await runBatch(this.d1, statements);
  }
}

type AuditDbRow = {
  id: number;
  created_at: number;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: string | null;
};

export class D1AuditQueryRepository implements AuditQueryRepository {
  constructor(private readonly db: Db) {}

  async list(filter: AuditFilter, limit: number): Promise<AuditRow[]> {
    const conds: SQL[] = [sql`1 = 1`];
    if (filter.actor) {
      conds.push(
        sql`(a.actor_user_id = ${filter.actor} OR lower(a.actor_email) LIKE ${likePattern(filter.actor.toLowerCase())} ESCAPE '\\')`,
      );
    }
    if (filter.action) {
      conds.push(
        sql`a.action LIKE ${`${filter.action.replace(/[\\%_]/g, (c) => `\\${c}`)}%`} ESCAPE '\\'`,
      );
    }
    if (filter.entityType) conds.push(sql`a.entity_type = ${filter.entityType}`);
    if (filter.from !== undefined) conds.push(sql`a.created_at >= ${filter.from}`);
    if (filter.to !== undefined) conds.push(sql`a.created_at <= ${filter.to}`);
    if (filter.beforeId !== undefined) conds.push(sql`a.id < ${filter.beforeId}`);
    const rows = await this.db.all<AuditDbRow>(sql`
      SELECT a.id, a.created_at, a.actor_user_id, a.actor_email, a.action, a.entity_type,
             a.entity_id, a.details
      FROM audit_log AS a
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY a.id DESC
      LIMIT ${limit}
    `);
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      actorUserId: r.actor_user_id,
      actorEmail: r.actor_email,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      details: r.details === null ? null : (JSON.parse(r.details) as unknown),
    }));
  }
}

export class D1StatsRepository implements StatsRepository {
  constructor(private readonly db: Db) {}

  async stats(activeLangs: readonly string[], since: number) {
    const langs = JSON.stringify(activeLangs);
    const [byLangRows, noCard, unusedMeaning, emptyTopics, users, other, sampleByDirection, job] =
      await Promise.all([
        // One pass over the live terms, per language; the totals are their sums.
        this.db.all<{
          lang: string;
          count: number;
          not_cards: number;
          awaiting: number;
          multiple_meanings: number;
          sample_set: number;
        }>(sql`
          SELECT lang, COUNT(*) AS count,
                 SUM(is_card = 0) AS not_cards,
                 SUM(awaiting_approval = 1) AS awaiting,
                 SUM(meaning_count > 1) AS multiple_meanings,
                 SUM(in_sample_set) AS sample_set
          FROM terms WHERE deleted_at IS NULL
          GROUP BY lang ORDER BY lang`),
        // "Unused data" (D-301): read through partial indexes, so only the matching terms.
        this.db.all<{ is_card: number; count: number }>(sql`
          SELECT is_card, COUNT(*) AS count FROM terms
          WHERE on_no_card = 1 AND deleted_at IS NULL GROUP BY is_card`),
        this.db.get<{ count: number }>(sql`
          SELECT COUNT(*) AS count FROM terms
          WHERE unused_meanings > 0 AND on_no_card = 0 AND deleted_at IS NULL`),
        // Topics no live term uses; "Other" holds the terms with none, so it is never one.
        this.db.get<{ count: number }>(sql`
          SELECT COUNT(*) AS count FROM topics AS tp
          WHERE tp.builtin = 0 AND NOT EXISTS (
            SELECT 1 FROM term_topics AS tt JOIN terms AS t ON t.id = tt.term_id AND t.deleted_at IS NULL
            WHERE tt.topic_id = tp.id)`),
        this.db
          .select({
            total: count(),
            admins: sql<number>`COALESCE(SUM(${user.role} = 'admin'), 0)`,
          })
          .from(user)
          .get(),
        this.db.get<{ trash: number; limit_events: number }>(sql`
          SELECT (SELECT COUNT(*) FROM terms WHERE deleted_at IS NOT NULL) AS trash,
                 (SELECT COUNT(*) FROM audit_log WHERE created_at >= ${since}
                    AND action = 'limit.exceeded') AS limit_events`),
        // What guests can play (D-038): the stored sample-set counts of the active directions.
        this.db.all<{ lang_source: string; lang_target: string; count: number }>(sql`
          SELECT c.lang_source, c.lang_target, c.count FROM practice_counts AS c
          WHERE c.topic_id = 0 AND c.sample = 1 AND c.count > 0
            AND c.lang_source IN (SELECT value FROM json_each(${langs}))
            AND c.lang_target IN (SELECT value FROM json_each(${langs}))
          ORDER BY c.lang_source, c.lang_target`),
        this.db.select().from(jobStatus).where(eq(jobStatus.job, 'hourly')).get(),
      ]);
    const sum = (key: 'count' | 'not_cards' | 'awaiting' | 'multiple_meanings' | 'sample_set') =>
      byLangRows.reduce((n, r) => n + (r[key] ?? 0), 0);
    const noCardOf = (isCard: 0 | 1) => noCard.find((r) => r.is_card === isCard)?.count ?? 0;
    return {
      total: sum('count'),
      notCards: sum('not_cards'),
      awaitingApproval: sum('awaiting'),
      multipleMeanings: sum('multiple_meanings'),
      sampleSet: sum('sample_set'),
      sampleByDirection: sampleByDirection.map((r) => ({
        langSource: r.lang_source,
        langTarget: r.lang_target,
        count: r.count,
      })),
      byLang: byLangRows.map((r) => ({ lang: r.lang, count: r.count })),
      unused: {
        cardsNotDealt: noCardOf(1),
        otherNoCard: noCardOf(0),
        unusedMeaning: unusedMeaning?.count ?? 0,
        emptyTopics: emptyTopics?.count ?? 0,
      },
      users: users?.total ?? 0,
      admins: users?.admins ?? 0,
      trash: other?.trash ?? 0,
      limitEvents: other?.limit_events ?? 0,
      hourlyJob: job
        ? { startedAt: job.startedAt, finishedAt: job.finishedAt, failed: job.failed }
        : null,
    };
  }
}
