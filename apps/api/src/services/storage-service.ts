import type { AdminStorage, StorageReport } from '@myvocab/contracts';
import {
  dayMinus,
  gauge,
  GITHUB_LIMITS,
  groupTables,
  PLAN_LIMITS,
  utcDay,
  worstStatus,
  type MeterStatus,
  type TableSize,
} from '@myvocab/core';
import type { StorageDay, StorageRepository } from '../repositories/interfaces';
import type { SettingsService } from './settings-service';

const HOUR = 60 * 60 * 1000;
/** Measurements are kept this long (days), for the change over 30 days with room to spare. */
export const STORAGE_KEPT_DAYS = 90;
/** The change is shown against the oldest measurement of the last 30 days. */
const CHANGE_DAYS = 30;
/** "Measure now" reads every row of every table: at most once in 10 minutes. */
export const MEASURE_AGAIN_MS = 10 * 60_000;
/** The backup workflow reports daily: no report for 36 hours is late. */
export const GITHUB_STALE_MS = 36 * HOUR;

/** What a `d1` day holds: the database's size then, and each table's [rows, estimated bytes]. */
type D1Data = { totalBytes: number | null; tables: Record<string, [number, number]> };

function d1Tables(day: StorageDay | undefined): TableSize[] {
  const tables = (day?.data as D1Data | undefined)?.tables ?? {};
  return Object.entries(tables).map(([table, [rows, bytes]]) => ({ table, rows, bytes }));
}

function d1Total(day: StorageDay | undefined): number | null {
  return (day?.data as D1Data | undefined)?.totalBytes ?? null;
}

/**
 * The newest day, and the oldest of the last CHANGE_DAYS to compare it with (undefined when there
 * is only the newest).
 */
function compared(
  days: StorageDay[],
  now: number,
): [StorageDay | undefined, StorageDay | undefined] {
  const newest = days.at(-1);
  const since = dayMinus(utcDay(now), CHANGE_DAYS);
  const oldest = days.find((d) => d.day >= since);
  return [oldest && oldest !== newest ? oldest : undefined, newest];
}

/** The change from the oldest day of the window to the newest; null with one day only. */
function change(
  oldest: StorageDay | undefined,
  newest: StorageDay | undefined,
  pick: (day: StorageDay) => number | null | undefined,
): AdminStorage['database']['change'] {
  if (!oldest || !newest || oldest.day === newest.day) return null;
  const [a, b] = [pick(oldest), pick(newest)];
  if (typeof a !== 'number' || typeof b !== 'number') return null;
  return { bytes: b - a, since: oldest.day };
}

/**
 * Storage (D-294): the database by type and the GitHub repositories, each against its limit.
 * The database is measured by the hourly job once a UTC day (and by "Measure now"); GitHub is
 * reported by the backup workflow. Sizes and counts only.
 */
export class StorageService {
  constructor(
    private readonly deps: {
      repo: StorageRepository;
      /** The database's size now, from D1; null when it can't tell. */
      databaseSize: () => Promise<number | null>;
      settings: SettingsService;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** POST /api/internal/storage: the GitHub figures, today's replacing any earlier ones. */
  async record(report: StorageReport): Promise<void> {
    const now = this.now();
    await this.deps.repo.save({
      day: utcDay(now),
      source: 'github',
      measuredAt: now,
      data: report,
    });
  }

  /** Reads every table now and stores it as today's measurement. */
  async measure(): Promise<void> {
    const now = this.now();
    const [tables, totalBytes] = await Promise.all([
      this.deps.repo.measureTables(),
      this.deps.databaseSize(),
    ]);
    const data: D1Data = {
      totalBytes,
      tables: Object.fromEntries(tables.map((t) => [t.table, [t.rows, t.bytes]])),
    };
    await this.deps.repo.save({ day: utcDay(now), source: 'd1', measuredAt: now, data });
  }

  /**
   * The hourly job: measures once a UTC day and drops the days older than STORAGE_KEPT_DAYS.
   * True when it measured.
   */
  async daily(): Promise<boolean> {
    const today = utcDay(this.now());
    const done = (await this.deps.repo.since('d1', today)).length > 0;
    if (!done) await this.measure();
    await this.deps.repo.prune(dayMinus(today, STORAGE_KEPT_DAYS - 1));
    return !done;
  }

  /** POST /api/admin/storage/measure: measures unless it did in the last 10 minutes. */
  async measureNow(): Promise<AdminStorage> {
    const latest = (await this.deps.repo.since('d1', utcDay(this.now()))).at(-1);
    if (!latest || this.now() - latest.measuredAt >= MEASURE_AGAIN_MS) await this.measure();
    return this.report();
  }

  /** GET /api/admin/storage. */
  async report(): Promise<AdminStorage> {
    const now = this.now();
    const kept = dayMinus(utcDay(now), STORAGE_KEPT_DAYS - 1);
    const [settings, d1Days, githubDays, live] = await Promise.all([
      this.deps.settings.get(),
      this.deps.repo.since('d1', kept),
      this.deps.repo.since('github', kept),
      this.deps.databaseSize(),
    ]);
    const plan = settings['cloudflare.plan'];
    const database = this.database(d1Days, live, PLAN_LIMITS[plan].dbSizeBytes, now);
    const github = this.github(githubDays, now);
    const statuses: MeterStatus[] = [];
    if (database.size) statuses.push(database.size.status);
    for (const r of github.repos) {
      statuses.push(r.size.status);
      if (r.artifacts) statuses.push(r.artifacts.total.status);
      if (r.largestFile) statuses.push(r.largestFile.status);
      if (r.cache) statuses.push(r.cache.status);
    }
    return { plan, status: worstStatus(statuses), database, github };
  }

  private database(
    days: StorageDay[],
    live: number | null,
    limit: number,
    now: number,
  ): AdminStorage['database'] {
    const [oldest, newest] = compared(days, now);
    const total = live ?? d1Total(newest);
    const groups = groupTables(d1Tables(newest));
    const estimated = groups.reduce((sum, g) => sum + g.bytes, 0);
    // The estimate can come out above the real size: then it is scaled down to fit.
    const scale = total !== null && estimated > total && estimated > 0 ? total / estimated : 1;
    const oldGroups = new Map(groupTables(d1Tables(oldest)).map((g) => [g.group, g.bytes]));
    const view: AdminStorage['database']['groups'] = groups.map((g) => ({
      id: g.group,
      bytes: Math.round(g.bytes * scale),
      rows: g.rows,
      change:
        oldest && newest && oldest.day !== newest.day
          ? { bytes: g.bytes - (oldGroups.get(g.group) ?? 0), since: oldest.day }
          : null,
      tables: g.tables.map((t) => ({
        name: t.table,
        rows: t.rows,
        bytes: Math.round(t.bytes * scale),
      })),
    }));
    if (total !== null && newest) {
      view.push({
        id: 'overhead',
        bytes: Math.max(0, total - Math.round(estimated * scale)),
        rows: null,
        change: null,
        tables: [],
      });
    }
    const againAt = newest ? newest.measuredAt + MEASURE_AGAIN_MS : null;
    return {
      size: total === null ? null : gauge(total, limit),
      change: change(oldest, newest, (d) => d1Total(d)),
      measuredAt: newest?.measuredAt ?? null,
      measureAgainAt: againAt !== null && againAt > now ? againAt : null,
      groups: view,
    };
  }

  private github(days: StorageDay[], now: number): AdminStorage['github'] {
    const [oldest, newest] = compared(days, now);
    if (!newest) return { measuredAt: null, stale: true, repos: [] };
    const report = newest.data as StorageReport;
    const before = new Map(
      ((oldest?.data as StorageReport | undefined)?.repos ?? []).map((r) => [r.repo, r.sizeBytes]),
    );
    const repos = report.repos.map((r) => {
      const files = Object.entries(r.files ?? {})
        .map(([name, bytes]) => ({ name, bytes }))
        .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
      const filesTotal = files.reduce((sum, f) => sum + f.bytes, 0);
      const kinds = (r.artifacts ?? [])
        .map((a) => ({ name: a.kind, count: a.count, bytes: a.bytes }))
        .sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
      const artifactBytes = kinds.reduce((sum, k) => sum + k.bytes, 0);
      const old = before.get(r.repo);
      return {
        repo: r.repo,
        visibility: r.visibility,
        size: gauge(r.sizeBytes, GITHUB_LIMITS.repoRecommendedBytes),
        change:
          oldest && oldest.day !== newest.day && old !== undefined
            ? { bytes: r.sizeBytes - old, since: oldest.day }
            : null,
        files,
        history: r.files ? Math.max(0, r.sizeBytes - filesTotal) : null,
        largestFile:
          r.largestFileBytes === undefined
            ? null
            : gauge(r.largestFileBytes, GITHUB_LIMITS.fileMaxBytes),
        artifacts: r.artifacts
          ? {
              // Public repositories' artifacts don't count toward the plan's storage.
              total: gauge(
                artifactBytes,
                r.visibility === 'private' ? GITHUB_LIMITS.artifactsPrivateBytes : null,
              ),
              kinds,
            }
          : null,
        cache: r.cacheBytes === undefined ? null : gauge(r.cacheBytes, GITHUB_LIMITS.cacheBytes),
      };
    });
    return {
      measuredAt: newest.measuredAt,
      stale: now - newest.measuredAt > GITHUB_STALE_MS,
      repos,
    };
  }
}
