import type { CardLabelsDraft, LanguageInfo, TableSize, TextDir, UsageDay } from '@myvocab/core';
import type { BackupKind, BackupReport, BackupRunView } from '@myvocab/contracts';

/**
 * Repository interfaces (PRD §10.4, dependency inversion): services depend on these, the D1
 * implementations live in ./d1. Tests can inject fakes.
 */

export type Actor = { userId: string; email: string } | null;

export type LanguageRow = LanguageInfo & {
  name: string;
  nativeName: string;
  /** Its name in the Hebrew UI (D-280). */
  nameHe: string;
  isActive: boolean;
  sortOrder: number;
  /** Its own card labels (D-229); null = not written. */
  labels: CardLabelsDraft;
};

export interface LanguageRepository {
  /** All languages, by sort order. */
  listAll(): Promise<LanguageRow[]>;
}

export type TopicRow = {
  id: number;
  slug: string;
  name: string;
  /** The name in the Hebrew UI (D-080); null = use `name`. */
  nameHe: string | null;
  isActive: boolean;
  sortOrder: number;
  /** A term can't be in this topic and that one together (D-046); kept symmetric. */
  excludesTopicId: number | null;
  /** The built-in "Other": the terms with no other topic; can't be changed or deleted (D-298). */
  builtin: boolean;
};

/** A topic as shown next to a term (known terms, saved cards, admin Terms list). */
export type TopicRef = { id: number; name: string; nameHe: string | null };

export interface TopicRepository {
  listAll(): Promise<TopicRow[]>;
}

export interface SettingsRepository {
  /** Raw stored values (JSON-decoded), keyed by setting key. Missing keys use defaults. */
  getAll(): Promise<Record<string, unknown>>;
}

/** The Usage page's daily numbers (`usage_daily`, PRD §7.10). */
export interface UsageDailyRepository {
  /** Writes (or replaces) the given days' numbers; missing metrics are left as they are. */
  upsert(days: readonly UsageDay[], now: number): Promise<number>;
  /** Every stored day from `since` ("YYYY-MM-DD") on. */
  since(since: string): Promise<UsageDay[]>;
  /** The newest stored day, or null when there is none. */
  latestDay(): Promise<string | null>;
  /** The database's size in bytes, as D1 reports it; null when unknown. */
  databaseSize(): Promise<number | null>;
}

export interface UsageRepository {
  get(subject: string, period: string): Promise<number>;
  increment(subject: string, period: string, by: number, now: number): Promise<void>;
  /**
   * Adds `by` only if the total stays within `limit`, in one statement (no race between check and
   * count); true when it was added. Nothing is written when it wasn't.
   */
  tryIncrement(
    subject: string,
    period: string,
    by: number,
    limit: number,
    now: number,
  ): Promise<boolean>;
  /** Inserts a marker row once per subject/period; true only the first time. */
  markOnce(subject: string, period: string, now: number): Promise<boolean>;
}

export type AuditEntry = {
  actor: Actor;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: unknown;
};

export interface AuditRepository {
  insert(entry: AuditEntry, now: number): Promise<void>;
}

export type AccountRow = { id: string; role: string };

export interface AccountRepository {
  find(userId: string): Promise<AccountRow | null>;
  /** Admins that are not banned. */
  countActiveAdmins(): Promise<number>;
  /** Accounts that are not admins and not banned (the home page count, D-036). */
  countRegisteredUsers(): Promise<number>;
  /**
   * Deletes the user and everything that belongs to them in one batch: sessions, accounts and
   * known terms and saved cards (FK cascade), usage counters, plus an audit entry.
   */
  deleteUser(userId: string, now: number): Promise<void>;
}

// ---------------------------------------------------------------------------------------------
// Admin (PRD §7, §12.4). Every mutation writes its audit entry in the same D1 batch.
// ---------------------------------------------------------------------------------------------

export type AuditDetails = { action: string; details: unknown };

export type TopicWithCount = TopicRow & { termCount: number };

export interface AdminTopicRepository {
  listWithCounts(): Promise<TopicWithCount[]>;
  /** The same list without the term counts, which read every term (D-298): for pickers. */
  listNames(): Promise<TopicRow[]>;
  get(id: number): Promise<TopicWithCount | null>;
  findBySlug(slug: string): Promise<TopicRow | null>;
  create(
    input: { slug: string; name: string; nameHe: string | null; isActive: boolean },
    actor: Actor,
    now: number,
  ): Promise<number>;
  update(
    id: number,
    changes: Partial<{ slug: string; name: string; nameHe: string | null; isActive: boolean }>,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<boolean>;
  /** Deletes only when no term links to it; false otherwise. Clears exclusions that name it. */
  delete(id: number, actor: Actor, audit: AuditDetails, now: number): Promise<boolean>;
  /**
   * Pairs `id` with `partnerId` (or unpairs it with null), both ways, and unpairs the topics
   * either was paired with before (D-046). Audited.
   */
  setExclusion(
    id: number,
    partnerId: number | null,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<void>;
  /** How many live terms are in both topics. */
  countInBoth(a: number, b: number): Promise<number>;
  reorder(ids: readonly number[], actor: Actor, now: number): Promise<void>;
}

export type LanguageChanges = Partial<{
  name: string;
  nativeName: string;
  nameHe: string;
  isActive: boolean;
  labels: Partial<CardLabelsDraft>;
}>;

export interface AdminLanguageRepository {
  /** Inserts an inactive language at the end of the order (D-027); false if the code exists. */
  create(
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
  ): Promise<boolean>;
  update(code: string, changes: LanguageChanges, actor: Actor, now: number): Promise<boolean>;
  /** The ready cards of every direction, inactive languages too (D-259), in the languages' order. */
  directionCards(): Promise<{ langSource: string; langTarget: string; cards: number }[]>;
  /** What still uses a language (terms in Trash too): a language is deleted only without any. */
  usage(code: string): Promise<LanguageUsage>;
  /**
   * Deletes an inactive language nothing uses (D-295), with its derived rows (cards, practice
   * pool) and with `off` as the turned-off directions; false if it is active or in use by then.
   */
  delete(
    code: string,
    off: readonly string[],
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<boolean>;
}

export type LanguageUsage = {
  terms: number;
  glosses: number;
  literals: number;
  quickTerms: number;
  cardFlags: number;
  known: number;
  saved: number;
};

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  role: string;
  banned: boolean;
  banReason: string | null;
  createdAt: number;
  lastSeenAt: number | null;
  savedCardsLimit: number | null;
};

export interface AdminUserRepository {
  get(id: string): Promise<AdminUserRow | null>;
  list(
    q: string | undefined,
    cursor: { createdAt: number; id: string } | null,
    limit: number,
  ): Promise<AdminUserRow[]>;
  countActiveAdmins(): Promise<number>;
  /** Applies role/ban changes (banning revokes every session) with their audit entries. */
  apply(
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
  ): Promise<void>;
}

export interface AdminSettingsRepository {
  write(
    values: Readonly<Record<string, unknown>>,
    actor: Actor,
    audit: AuditDetails,
    now: number,
  ): Promise<void>;
}

export type AuditRow = {
  id: number;
  createdAt: number;
  actorUserId: string | null;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: unknown;
};

export type AuditFilter = {
  actor?: string | undefined;
  action?: string | undefined;
  entityType?: string | undefined;
  from?: number | undefined;
  to?: number | undefined;
  beforeId?: number | undefined;
};

export interface AuditQueryRepository {
  list(filter: AuditFilter, limit: number): Promise<AuditRow[]>;
}

export interface StatsRepository {
  stats(
    activeLangs: readonly string[],
    since: number,
  ): Promise<{
    total: number;
    notCards: number;
    awaitingApproval: number;
    multipleMeanings: number;
    sampleSet: number;
    sampleByDirection: { langSource: string; langTarget: string; count: number }[];
    byLang: { lang: string; count: number }[];
    /** "Unused data" (D-301). */
    unused: {
      cardsNotDealt: number;
      otherNoCard: number;
      unusedMeaning: number;
      emptyTopics: number;
    };
    users: number;
    admins: number;
    trash: number;
    limitEvents: number;
    /** The hourly job's last run (`job_status`), or null before the first. */
    hourlyJob: { startedAt: number; finishedAt: number; failed: string[] } | null;
  }>;
}

/** Backup runs reported by the backup workflow (`backup_runs`, PRD §7.12). Counts only. */
export interface BackupRunRepository {
  /** Stores a run; a repeated report of the same run (kind, run id, status) is ignored. */
  add(report: BackupReport, at: number): Promise<void>;
  /** Runs of every kind since `since` (ms), newest first. */
  since(since: number): Promise<(BackupRunView & { kind: BackupKind })[]>;
  /** The newest successful run of each kind, whenever it was. */
  lastSuccess(): Promise<Partial<Record<BackupKind, number>>>;
  /** The newest runs of every kind, whenever they were, newest first (the Secrets page, D-223). */
  latest(limit: number): Promise<(BackupRunView & { kind: BackupKind })[]>;
  /** Rows of the content tables now. */
  contentCounts(): Promise<Record<string, number>>;
}

export type StorageSource = 'd1' | 'github';
/** One day's measurement of one place (`storage_daily`, D-294). Sizes and counts only. */
export type StorageDay = {
  day: string;
  source: StorageSource;
  measuredAt: number;
  data: Record<string, unknown>;
};

export interface StorageRepository {
  /** Every table's rows and estimated bytes (data and indexes), read from the database now. */
  measureTables(): Promise<TableSize[]>;
  /** Stores a day's measurement, replacing that day's earlier one. */
  save(day: StorageDay): Promise<void>;
  /** A place's measurements from `sinceDay` (YYYY-MM-DD), oldest first. */
  since(source: StorageSource, sinceDay: string): Promise<StorageDay[]>;
  /** Deletes the days before `beforeDay`. */
  prune(beforeDay: string): Promise<void>;
}
