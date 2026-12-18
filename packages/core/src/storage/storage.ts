/**
 * Storage (D-294): what the app keeps where, by type, against each place's published limits.
 * Pure: the database tables' groups, GitHub's limits and the status of one figure against its limit.
 * The Cloudflare database limits are the plan's (usage/meters.ts PLAN_LIMITS).
 */
import { statusFor, type MeterStatus } from '../usage/meters';

/** The types of data in the database, in the order the Storage page lists them. */
export const STORAGE_GROUPS = [
  'vocabulary',
  'derived',
  'learners',
  'admin',
  'housekeeping',
  'other',
] as const;
export type StorageGroup = (typeof STORAGE_GROUPS)[number];

/**
 * Every table of the database and its type. A test fails when a table of the schema is missing
 * here, so a new table can't be left out; a table found only on the live database counts as other.
 */
export const TABLE_GROUPS: Record<string, StorageGroup> = {
  // What the admin writes: the vocabulary and its work lists.
  languages: 'vocabulary',
  topics: 'vocabulary',
  terms: 'vocabulary',
  meanings: 'vocabulary',
  meaning_glosses: 'vocabulary',
  term_meanings: 'vocabulary',
  term_topics: 'vocabulary',
  quick_terms: 'vocabulary',
  card_flags: 'vocabulary',
  meaning_warning_reviews: 'vocabulary',
  // Rebuilt from the vocabulary (cards, gaps, the practice pool, search words).
  term_cards: 'derived',
  practice_pool: 'derived',
  term_gaps: 'derived',
  term_derived_pending: 'derived',
  term_search_words: 'derived',
  // Learners and their sign-in, progress and statistics.
  user: 'learners',
  session: 'learners',
  account: 'learners',
  verification: 'learners',
  user_known_terms: 'learners',
  user_saved_cards: 'learners',
  practice_counts: 'learners',
  learner_daily: 'learners',
  known_term_ranks: 'learners',
  // The admin's records.
  audit_log: 'admin',
  backup_runs: 'admin',
  storage_daily: 'admin',
  // What keeps the app running.
  usage_counters: 'housekeeping',
  usage_daily: 'housekeeping',
  app_settings: 'housekeeping',
  job_status: 'housekeeping',
  d1_migrations: 'housekeeping',
};

export function tableGroup(table: string): StorageGroup {
  return (Object.hasOwn(TABLE_GROUPS, table) && TABLE_GROUPS[table]) || 'other';
}

const MB = 1_000_000;
const GB = 1_000_000_000;

/**
 * When the limits below were last compared with the pages in STORAGE_LIMIT_SOURCES; the Storage
 * page shows it. Neither GitHub nor Cloudflare offers an API for them: update both when they change.
 */
export const STORAGE_LIMITS_CHECKED = '2026-12-18';

/** GitHub's published limits for a repository and for GitHub Actions on the Free plan. */
export const GITHUB_LIMITS = {
  /** GitHub recommends a repository stay under 1 GB (a guide, not a hard stop). */
  repoRecommendedBytes: 1 * GB,
  /** GitHub refuses a file over 100 MiB; shown as a round 100 MB, a little on the safe side. */
  fileMaxBytes: 100 * MB,
  /** Artifacts (with Packages) of the account's private repositories, Free plan; public ones are free. */
  artifactsPrivateBytes: 500 * MB,
  /** Caches per repository; GitHub removes the least recently used above it. */
  cacheBytes: 10 * GB,
} as const;

/** Kept by Cloudflare for a fixed time, with no size reported: listed, not measured. */
export const UNMEASURED_RETENTION = {
  /** Analytics Engine (the app's event counts): three months. */
  events: { free: '3 months', paid: '3 months' },
  /** Workers Logs: 3 days on Free, 7 on Paid. */
  logs: { free: '3 days', paid: '7 days' },
} as const;

export const STORAGE_LIMIT_SOURCES = {
  githubRepo:
    'https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github',
  githubActions: 'https://docs.github.com/en/actions/reference/limits',
  cloudflareLogs: 'https://developers.cloudflare.com/workers/observability/logs/workers-logs/',
  cloudflareEvents: 'https://developers.cloudflare.com/analytics/analytics-engine/limits/',
} as const;

/** One figure against its limit; no limit: no percent and always ok. */
export type StorageGauge = {
  value: number;
  limit: number | null;
  percent: number | null;
  status: MeterStatus;
};

export function gauge(value: number, limit: number | null): StorageGauge {
  const percent = limit && limit > 0 ? (value / limit) * 100 : null;
  return { value, limit, percent, status: statusFor(percent) };
}

const RANK: Record<MeterStatus, number> = { ok: 0, warn: 1, danger: 2 };

/** The worst of several statuses (ok when there are none). */
export function worstStatus(statuses: readonly MeterStatus[]): MeterStatus {
  return statuses.reduce<MeterStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok');
}

/**
 * An artifact's kind from its name: a run's number at the end is dropped, so the daily
 * "full-backup-48080077420" artifacts count together as "full-backup".
 */
export function artifactKind(name: string): string {
  return name.replace(/-\d{6,}$/, '');
}

/** Bytes per table, as the database estimate gives them. */
export type TableSize = { table: string; rows: number; bytes: number };

export type GroupSize = { group: StorageGroup; rows: number; bytes: number; tables: TableSize[] };

/**
 * The tables summed by type, in STORAGE_GROUPS order, the biggest table first in each; types with
 * no table are left out.
 */
export function groupTables(tables: readonly TableSize[]): GroupSize[] {
  const by = new Map<StorageGroup, GroupSize>();
  for (const t of tables) {
    const group = tableGroup(t.table);
    const g = by.get(group) ?? { group, rows: 0, bytes: 0, tables: [] };
    g.rows += t.rows;
    g.bytes += t.bytes;
    g.tables.push(t);
    by.set(group, g);
  }
  return STORAGE_GROUPS.flatMap((group) => {
    const g = by.get(group);
    if (!g) return [];
    g.tables.sort((a, b) => b.bytes - a.bytes || a.table.localeCompare(b.table));
    return [g];
  });
}
