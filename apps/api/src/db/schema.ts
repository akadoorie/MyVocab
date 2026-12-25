/**
 * Database schema (PRD §11.1). SQLite (D1) via Drizzle. Our timestamps are INTEGER epoch ms.
 * Every table and relationship is explained in DATABASE.md at the repo root: update it with any
 * schema change.
 *
 * Notes:
 * - Terms and meanings use UUIDs (D-133). A term's literal translations are JSON in its row; its
 *   hints and other synonyms in a meaning are JSON on its `term_meanings` row.
 * - The link and derived tables with small rows, `usage_counters`, `usage_daily`, `learner_daily`
 *   and `known_term_ranks` are WITHOUT ROWID. Drizzle can't express that, so the migrations are written by hand and a test asserts it
 *   (D-010).
 * - Better Auth tables use camelCase property names (the adapter maps by property name) and
 *   snake_case column names.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { LangCode, StoredCard, TextDir } from '@myvocab/core';

// ---------------------------------------------------------------------------------------------
// Better Auth (core tables + admin plugin fields)
// ---------------------------------------------------------------------------------------------

export const user = sqliteTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    image: text('image'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    // admin plugin
    role: text('role').notNull().default('user'),
    banned: integer('banned', { mode: 'boolean' }).notNull().default(false),
    banReason: text('ban_reason'),
    banExpires: integer('ban_expires', { mode: 'timestamp_ms' }),
    // Saved-cards limit for this user; null = the default setting (FR-A43). Not writable by users.
    savedCardsLimit: integer('saved_cards_limit'),
  },
  // New sign-ups per day for the Learners page (FR-A86).
  (t) => [index('ix_user_created').on(t.createdAt)],
);

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // admin plugin
    impersonatedBy: text('impersonated_by'),
  },
  (t) => [index('ix_session_user').on(t.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('ix_account_user').on(t.userId)],
);

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('ix_verification_identifier').on(t.identifier)],
);

// ---------------------------------------------------------------------------------------------
// Content
// ---------------------------------------------------------------------------------------------

export const languages = sqliteTable(
  'languages',
  {
    code: text('code').primaryKey(),
    name: text('name').notNull(),
    nativeName: text('native_name').notNull(),
    /** Its name in the Hebrew UI (D-280); '' only on a language added before it, never active. */
    nameHe: text('name_he').notNull().default(''),
    dir: text('dir').$type<TextDir>().notNull(),
    script: text('script').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    // The card's labels in this language (D-229); null = the English default. The back's labels come
    // from the target language, the hints area's from the source language.
    labelTranslation: text('label_translation'),
    labelTranslationAlsoLiteral: text('label_translation_also_literal'),
    labelGloss: text('label_gloss'),
    labelLiteral: text('label_literal'),
    labelSynonyms: text('label_synonyms'),
    labelNoSynonyms: text('label_no_synonyms'),
    labelNoHints: text('label_no_hints'),
  },
  () => [check('ck_languages_dir', sql`dir IN ('ltr','rtl')`)],
);

export const topics = sqliteTable(
  'topics',
  {
    id: integer('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    /** The name in the Hebrew UI (D-080); null = the UI shows `name`. */
    nameHe: text('name_he'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    /**
     * A term can't be in this topic and that one together (D-046), e.g. "Expressions (except
     * Idioms)" and "Idioms". Kept symmetric by the topic service; a plain id (no foreign key, so
     * the column can be added without rebuilding the table).
     */
    excludesTopicId: integer('excludes_topic_id'),
    /**
     * The built-in "Other" (D-298): the terms with no other topic. It has no `term_topics` rows (its
     * terms are those with none), can't be changed or deleted, and is listed last.
     */
    builtin: integer('builtin', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('ux_topics_builtin')
      .on(t.builtin)
      .where(sql`builtin = 1`),
  ],
);

/**
 * One row per term: a word, an expression or an idiom in one language (PRD §8.1, D-133). Its
 * meanings, glosses and translations live in `term_meanings` / `meaning_glosses`.
 */
export const terms = sqliteTable(
  'terms',
  {
    id: text('id').primaryKey(), // UUID
    lang: text('lang')
      .notNull()
      .references(() => languages.code),
    text: text('text').notNull(),
    // The identity key (PRD §8.2): vowel marks count, so the same letters with other vowels are
    // another term (D-269).
    normalizedText: text('normalized_text').notNull(),
    // The same without vowel marks: search, A–Z order and the same-letters rule (D-269).
    lettersText: text('letters_text').notNull().default(''),
    // Practised as a card of its own; a term typed as a new translation starts as No.
    isCard: integer('is_card', { mode: 'boolean' }).notNull().default(true),
    // Created by an agent and not yet approved by an admin.
    awaitingApproval: integer('awaiting_approval', { mode: 'boolean' }).notNull().default(false),
    // Guests play only these terms (D-038). New terms start outside the set.
    inSampleSet: integer('in_sample_set', { mode: 'boolean' }).notNull().default(false),
    // Word-for-word translation per other language.
    literal: text('literal', { mode: 'json' })
      .$type<Record<LangCode, string[]>>()
      .notNull()
      .default(sql`'{}'`),
    // Languages where the literal translation is the same as the translation.
    literalSameAsTranslation: text('literal_same_as_translation', { mode: 'json' })
      .$type<LangCode[]>()
      .notNull()
      .default(sql`'[]'`),
    // Derived: how many meanings the term has (for the "Multiple meanings" filter).
    meaningCount: integer('meaning_count').notNull().default(0),
    // Derived (D-301): on no card in any direction, its own or another term's back ("Unused data").
    onNoCard: integer('on_no_card', { mode: 'boolean' }).notNull().default(false),
    // Derived (D-301): how many of its meanings show on none of its cards (no gloss, no other
    // language).
    unusedMeanings: integer('unused_meanings').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
    deletedBy: text('deleted_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [
    check('ck_terms_is_card', sql`is_card IN (0,1)`),
    check('ck_terms_awaiting_approval', sql`awaiting_approval IN (0,1)`),
    check('ck_terms_in_sample_set', sql`in_sample_set IN (0,1)`),
    check('ck_terms_literal_object', sql`json_valid(literal) AND json_type(literal) = 'object'`),
    // No literal translation into the term's own language (PRD §8.1).
    check('ck_terms_no_own_literal', sql`json_extract(literal, '$."' || lang || '"') IS NULL`),
    check(
      'ck_terms_same_as_array',
      sql`json_valid(literal_same_as_translation) AND json_type(literal_same_as_translation) = 'array'`,
    ),
    uniqueIndex('ux_terms_identity')
      .on(t.lang, t.normalizedText)
      .where(sql`deleted_at IS NULL`),
    index('ix_terms_trash')
      .on(t.deletedAt)
      .where(sql`deleted_at IS NOT NULL`),
    index('ix_terms_awaiting')
      .on(t.lang)
      .where(sql`awaiting_approval = 1 AND deleted_at IS NULL`),
    index('ix_terms_not_card')
      .on(t.lang)
      .where(sql`is_card = 0 AND deleted_at IS NULL`),
    index('ix_terms_multiple')
      .on(t.lang)
      .where(sql`meaning_count > 1 AND deleted_at IS NULL`),
    // The Dashboard's "Unused data" counts read only the matching terms (D-301).
    index('ix_terms_on_no_card')
      .on(t.isCard)
      .where(sql`on_no_card = 1 AND deleted_at IS NULL`),
    index('ix_terms_unused_meanings')
      .on(t.id)
      .where(sql`unused_meanings > 0 AND on_no_card = 0 AND deleted_at IS NULL`),
    // The admin Terms list's sort orders (cursor paging, §11.2).
    index('ix_terms_updated')
      .on(t.updatedAt, t.id)
      .where(sql`deleted_at IS NULL`),
    index('ix_terms_created')
      .on(t.createdAt, t.id)
      .where(sql`deleted_at IS NULL`),
    index('ix_terms_text')
      .on(t.lettersText, t.id)
      .where(sql`deleted_at IS NULL`),
    // The terms with the same letters (D-269).
    index('ix_terms_letters')
      .on(t.lang, t.lettersText)
      .where(sql`deleted_at IS NULL`),
  ],
);

/** One row per meaning, shared by the terms of every language (D-133). */
export const meanings = sqliteTable('meanings', {
  id: text('id').primaryKey(), // UUID
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** A meaning described in one language (optional, one per language). WITHOUT ROWID. */
export const meaningGlosses = sqliteTable(
  'meaning_glosses',
  {
    meaningId: text('meaning_id')
      .notNull()
      .references(() => meanings.id, { onDelete: 'cascade' }),
    lang: text('lang')
      .notNull()
      .references(() => languages.code),
    text: text('text').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meaningId, t.lang] })],
);

/**
 * A term in a meaning: the link, its order on both sides, and what belongs to the term in this
 * meaning (hints, other synonyms). WITHOUT ROWID.
 */
export const termMeanings = sqliteTable(
  'term_meanings',
  {
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    meaningId: text('meaning_id')
      .notNull()
      .references(() => meanings.id, { onDelete: 'cascade' }),
    positionInTerm: integer('position_in_term').notNull(),
    positionInMeaning: integer('position_in_meaning').notNull(),
    hints: text('hints', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    otherSynonyms: text('other_synonyms', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
  },
  (t) => [
    primaryKey({ columns: [t.termId, t.meaningId] }),
    index('ix_term_meanings_meaning').on(t.meaningId, t.termId),
    check('ck_term_meanings_hints_array', sql`json_valid(hints) AND json_type(hints) = 'array'`),
    check(
      'ck_term_meanings_other_synonyms_array',
      sql`json_valid(other_synonyms) AND json_type(other_synonyms) = 'array'`,
    ),
  ],
);

export const termTopics = sqliteTable(
  'term_topics',
  {
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    topicId: integer('topic_id')
      .notNull()
      .references(() => topics.id, { onDelete: 'restrict' }),
  },
  (t) => [
    primaryKey({ columns: [t.termId, t.topicId] }),
    index('ix_term_topics_topic').on(t.topicId, t.termId),
  ],
);

/**
 * Quick terms (D-274): a term the admin typed in a hurry, maybe misspelled, to define later. Not a
 * term: no meanings, no practice, no derived data, not in the exports. "Make a term" creates the
 * real term and deletes the entry in the same batch.
 */
export const quickTerms = sqliteTable(
  'quick_terms',
  {
    id: text('id').primaryKey(), // UUID
    lang: text('lang')
      .notNull()
      .references(() => languages.code),
    text: text('text').notNull(),
    // Where it was heard, a rough meaning…; null when none.
    note: text('note'),
    // The text without vowel marks (as `terms.letters_text`): the same entry can't be added twice,
    // and the list shows when a term with these letters exists.
    lettersText: text('letters_text').notNull(),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ux_quick_terms_letters').on(t.lang, t.lettersText),
    index('ix_quick_terms_created').on(t.createdAt),
  ],
);

/**
 * Cards to fix (D-281): a card the admin flagged in a practice (✎ → Flag for later), with a note, to
 * fix later in the term editor. One row per card: the term and the direction's target language.
 * Not derived data: typed by hand, in the content backups, not in the exports.
 */
export const cardFlags = sqliteTable(
  'card_flags',
  {
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    langTarget: text('lang_target')
      .notNull()
      .references(() => languages.code),
    // What is wrong or could be better; null when none.
    note: text('note'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.termId, t.langTarget] }),
    index('ix_card_flags_created').on(t.createdAt),
  ],
);

/**
 * Meaning warnings marked "Reviewed" (D-290): the admin looked and it's not a problem, so the
 * Meanings list and the Resolve page's notes don't show it. Keyed by the warning ("similar:<a>:<b>",
 * "crowded:<id>:<lang>", …, from @myvocab/core); the fingerprint is what it was found from, and the
 * mark holds only while that is the same. Goes with either meaning. Typed by hand: in the content
 * backups.
 */
export const meaningWarningReviews = sqliteTable(
  'meaning_warning_reviews',
  {
    key: text('key').primaryKey(),
    meaningId: text('meaning_id')
      .notNull()
      .references(() => meanings.id, { onDelete: 'cascade' }),
    // The other meaning of a pair's warning; null for a meaning's own.
    otherMeaningId: text('other_meaning_id').references(() => meanings.id, {
      onDelete: 'cascade',
    }),
    fingerprint: text('fingerprint').notNull(),
    reviewedBy: text('reviewed_by').references(() => user.id, { onDelete: 'set null' }),
    reviewedAt: integer('reviewed_at').notNull(),
  },
  (t) => [
    index('ix_meaning_warning_reviews_meaning').on(t.meaningId),
    index('ix_meaning_warning_reviews_other').on(t.otherMeaningId),
  ],
);

/**
 * Known memory: one row per user + term + target language. It hides the term only in the
 * direction it was marked in (FR-L54, D-028). WITHOUT ROWID.
 */
export const userKnownTerms = sqliteTable(
  'user_known_terms',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    langTarget: text('lang_target').notNull(),
    knownInRound: integer('known_in_round').notNull(),
    knownAt: integer('known_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.termId, t.langTarget] }),
    index('ix_known_term').on(t.termId),
    check('ck_known_round', sql`known_in_round >= 1`),
  ],
);

/** Saved cards: one row per user + term + target language (§6.7). WITHOUT ROWID. */
export const userSavedCards = sqliteTable(
  'user_saved_cards',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    langTarget: text('lang_target').notNull(),
    savedAt: integer('saved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.termId, t.langTarget] }),
    index('ix_saved_term').on(t.termId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Derived data: rebuilt from the tables above on every admin change; never edited by hand
// (PRD §11.2). All WITHOUT ROWID except term_cards (rows of about 1 KB).
// ---------------------------------------------------------------------------------------------

/**
 * Ready cards: one finished card per term and playable direction, stored without its ID and empty
 * values (`storedCard`, D-296). "All topics" and guests pick from here at random (`rand_key`, the
 * two partial indexes); the practice pool holds only the topics.
 */
export const termCards = sqliteTable(
  'term_cards',
  {
    id: integer('id').primaryKey(),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    langTarget: text('lang_target').notNull(),
    card: text('card', { mode: 'json' }).$type<StoredCard>().notNull(),
    /** The term's language. */
    langSource: text('lang_source').notNull().default(''),
    /** Practised as a card of its own, once approved (FR-A10b): what a practice can deal. */
    inPool: integer('in_pool', { mode: 'boolean' }).notNull().default(false),
    /** In the sample set (guests, D-038). */
    sample: integer('sample', { mode: 'boolean' }).notNull().default(false),
    randKey: integer('rand_key').notNull().default(0),
  },
  (t) => [
    uniqueIndex('ux_term_cards').on(t.termId, t.langTarget),
    index('ix_cards_pick')
      .on(t.langSource, t.langTarget, t.randKey)
      .where(sql`in_pool = 1`),
    index('ix_cards_pick_sample')
      .on(t.langSource, t.langTarget, t.randKey)
      .where(sql`in_pool = 1 AND sample = 1`),
  ],
);

/**
 * The practice pool: one row per playable card and topic. "All topics" (topic 0) and the sample set
 * are picked from `term_cards` (D-296), so `topic_id` is never 0 and `sample` always 0 (migration
 * 0027 deleted the rows from before).
 */
export const practicePool = sqliteTable(
  'practice_pool',
  {
    langSource: text('lang_source').notNull(),
    langTarget: text('lang_target').notNull(),
    topicId: integer('topic_id').notNull(),
    sample: integer('sample', { mode: 'boolean' }).notNull(),
    randKey: integer('rand_key').notNull(),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({
      columns: [t.langSource, t.langTarget, t.topicId, t.sample, t.randKey, t.termId],
    }),
    index('ix_pool_term').on(t.termId),
  ],
);

/** Stored counts of the pool, kept with +1 / −1 updates. */
export const practiceCounts = sqliteTable(
  'practice_counts',
  {
    langSource: text('lang_source').notNull(),
    langTarget: text('lang_target').notNull(),
    topicId: integer('topic_id').notNull(),
    sample: integer('sample', { mode: 'boolean' }).notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.langSource, t.langTarget, t.topicId, t.sample] })],
);

/**
 * Terms whose derived rows must be rebuilt: marked (and their old derived rows removed) in the same
 * batch as the change, cleared by the rebuild right after; the hourly cron finishes any left over.
 */
export const termDerivedPending = sqliteTable('term_derived_pending', {
  termId: text('term_id')
    .primaryKey()
    .references(() => terms.id, { onDelete: 'cascade' }),
  markedAt: integer('marked_at').notNull(),
});

/** One row per normalized word of a term's text (prefix search and autocomplete). */
export const termSearchWords = sqliteTable(
  'term_search_words',
  {
    lang: text('lang').notNull(),
    word: text('word').notNull(),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.lang, t.word, t.termId] }),
    index('ix_search_words_term').on(t.termId),
  ],
);

// ---------------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------------

/**
 * Anti-scraping counters (PRD §14.3), and two shared daily totals for the Learners page
 * (`practices:learners`, `known:marks`, FR-A86). Raw IPs are never stored.
 */
export const usageCounters = sqliteTable(
  'usage_counters',
  {
    subject: text('subject').notNull(),
    period: text('period').notNull(),
    count: integer('count').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.subject, t.period] }),
    // One day or hour across all subjects (the Learners page and the cleanup). Written once per
    // subject and period: adding to a count doesn't touch it.
    index('ix_usage_period').on(t.period),
  ],
);

/**
 * One number per meter per UTC day for the Usage page (PRD §7.10, FR-A83): Cloudflare account
 * totals and the database size. Counts only, nothing per person; kept indefinitely (~3,000 rows a
 * year). Written by the hourly job.
 */
export const usageDaily = sqliteTable(
  'usage_daily',
  {
    day: text('day').notNull(),
    metric: text('metric').notNull(),
    value: real('value').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric] })],
);

/**
 * One number per learner statistic per UTC day for the Learners page (PRD §7.11, FR-A86): active
 * learners, sign-ups, practices, cards served, guest practices, known marks. Counts only, nothing
 * per person; kept indefinitely (~2,200 rows a year). Written by the hourly job.
 */
export const learnerDaily = sqliteTable(
  'learner_daily',
  {
    day: text('day').notNull(),
    metric: text('metric').notNull(),
    value: integer('value').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric] })],
);

/**
 * The terms known by the most and by the fewest learners (FR-A87): 10 rows per list, replaced once a
 * UTC day by the hourly job (counting every known mark is too costly to do on each page view).
 */
export const knownTermRanks = sqliteTable(
  'known_term_ranks',
  {
    list: text('list').$type<'most' | 'fewest'>().notNull(),
    rank: integer('rank').notNull(),
    termId: text('term_id')
      .notNull()
      .references(() => terms.id, { onDelete: 'cascade' }),
    known: integer('known').notNull(),
    day: text('day').notNull(),
  },
  (t) => [primaryKey({ columns: [t.list, t.rank] }), index('ix_ranks_term').on(t.termId)],
);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * Append-only audit log (no update/delete API); the hourly cron deletes entries about users and
 * guests after 30 days (FR-A72). No FK on the actor: history outlives users.
 */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey(),
    actorUserId: text('actor_user_id'),
    actorEmail: text('actor_email'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: text('details', { mode: 'json' }).$type<unknown>(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('ix_audit_time').on(t.createdAt)],
);

/**
 * Backup runs as reported by the backup workflow (PRD §7.12): kind, status and counts only, never
 * content. The hourly job keeps 90 days. A repeated report of the same run is ignored.
 */
export const backupRuns = sqliteTable(
  'backup_runs',
  {
    id: integer('id').primaryKey(),
    kind: text('kind').$type<'content' | 'full' | 'restoreTest'>().notNull(),
    status: text('status').$type<'ok' | 'failed'>().notNull(),
    runId: text('run_id'),
    at: integer('at').notNull(),
    /** repo, commit, size, rows per table and changes (counts only). */
    details: text('details', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    index('ix_backup_kind_at').on(t.kind, t.at),
    uniqueIndex('ux_backup_run').on(t.kind, t.runId, t.status),
  ],
);

/**
 * The hourly job's last run (PRD §7.1, FR-A2): one row per job, replaced at the end of each run, so
 * the Dashboard can say when it last ran and whether a step failed.
 */
export const jobStatus = sqliteTable('job_status', {
  job: text('job').primaryKey(),
  startedAt: integer('started_at').notNull(),
  finishedAt: integer('finished_at').notNull(),
  /** The steps that failed in that run (empty when all passed). */
  failed: text('failed', { mode: 'json' }).$type<string[]>().notNull(),
});

/**
 * Storage (D-294): one measurement per place per UTC day, replaced when measured again that day.
 * `d1`: the database's size and each table's rows and estimated bytes (the hourly job, once a day,
 * or "Measure now"); `github`: the repositories' sizes as the backup workflow reports them. Sizes
 * and counts only. Kept 90 days, for each type's change over 30 days.
 */
export const storageDaily = sqliteTable(
  'storage_daily',
  {
    day: text('day').notNull(),
    source: text('source').$type<'d1' | 'github'>().notNull(),
    measuredAt: integer('measured_at').notNull(),
    data: text('data', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.source] })],
);
