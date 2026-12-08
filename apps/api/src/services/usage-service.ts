import { buildUsageReport, dayMinus, utcDay, type UsageDay, type UsageReport } from '@myvocab/core';
import {
  analyticsMessage,
  MAX_QUERY_DAYS,
  RETENTION_DAYS,
  type UsageAnalytics,
} from '../lib/cloudflare-analytics';
import type { AdminUsageDetails, UsageDetailRange } from '@myvocab/contracts';
import type { EventCounts, EventDay } from '../lib/app-events';
import type { UsageDetailsSource } from '../lib/usage-details';
import type { PublicCache } from '../lib/public-cache';
import type { UsageDailyRepository } from '../repositories/interfaces';
import type { SettingsService } from './settings-service';

/**
 * The hourly job's analytics call (D-217): a longer wait than the page's, and one more try.
 * Cloudflare's analytics answered in ~0.2 s from outside but over 10 s right after midnight UTC.
 */
export const SNAPSHOT_TIMEOUT_MS = 20_000;

/** Days of history the Usage page reads (30 shown, plus the month so far on the Paid plan). */
const READ_DAYS = 31;

export type UsageView = UsageReport & {
  connected: boolean;
  updatedAt: string | null;
  /** Today's numbers couldn't be read from Cloudflare: the page shows what is stored. */
  liveError: boolean;
};

/**
 * The Usage page (PRD §7.10, FR-A80–A84): Cloudflare's account totals per day, kept in
 * `usage_daily` by the hourly job, plus today's numbers read live (cached a few minutes).
 */
export class UsageService {
  constructor(
    private readonly deps: {
      /** null when the analytics token isn't configured. */
      analytics: UsageAnalytics | null;
      /** The app's own counted events (server errors); null when not connected. */
      events?: EventCounts | null;
      /** Routes, burst refusals and the costliest statements (D-218); null when not connected. */
      details?: UsageDetailsSource | null;
      daily: UsageDailyRepository;
      settings: SettingsService;
      cache: PublicCache;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /**
   * The hourly job (FR-A83): yesterday's and today's totals (yesterday is final after midnight),
   * or everything Cloudflare still keeps on the first run. Returns the rows written.
   */
  async snapshot(): Promise<number> {
    const now = this.now();
    const today = utcDay(now);
    const days: UsageDay[] = [];
    const { analytics } = this.deps;
    if (analytics) {
      const latest = await this.deps.daily.latestDay();
      // Cloudflare refuses the oldest day of its window once the hour moves on: one day of margin.
      let since = latest === null ? dayMinus(today, RETENTION_DAYS - 2) : dayMinus(today, 1);
      while (since <= today) {
        const until = minDay(dayMinus(since, -(MAX_QUERY_DAYS - 1)), today);
        const [from, to] = [since, until];
        const read = () => analytics.daily(from, to, { timeoutMs: SNAPSHOT_TIMEOUT_MS });
        days.push(...(await read().catch(read)));
        since = dayMinus(until, -1);
      }
    }
    if (this.deps.events) {
      // The app's 500s for yesterday and today (Analytics Engine keeps 3 months; the first run
      // fills what it has).
      const since =
        (await this.deps.daily.latestDay()) === null ? dayMinus(today, 89) : dayMinus(today, 1);
      mergeEvents(days, await this.deps.events.daily(since, today));
    }
    const size = await this.deps.daily.databaseSize();
    if (size !== null) {
      const entry = days.find((d) => d.day === today) ?? { day: today };
      entry.dbSizeBytes = size;
      if (!days.includes(entry)) days.push(entry);
    }
    return this.deps.daily.upsert(days, now);
  }

  /**
   * GET /api/admin/usage/details (FR-A84b–c, D-218): read from Cloudflare, kept a few minutes like
   * today's numbers. A part that can't be read is left empty and `partial` says so.
   */
  async details(range: UsageDetailRange): Promise<AdminUsageDetails> {
    const { details } = this.deps;
    const empty = { routes: [], queries: [], rowsReadTotal: 0, burst: [], partial: false };
    if (!details) return { connected: false, ...empty };
    const today = utcDay(this.now());
    const since = range === 'today' ? today : dayMinus(today, 6);
    return this.deps.cache(`usage-details:${range}:${today}`, async () => {
      const [routes, burst, queries] = await Promise.allSettled([
        details.routes(since, today),
        details.burst(since, today),
        details.queries(since, today),
      ]);
      const failed = [routes, burst, queries].filter((r) => r.status === 'rejected');
      for (const r of failed) {
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'usage details read failed',
            name: (r.reason as Error).name,
            message: analyticsMessage(r.reason),
          }),
        );
      }
      return {
        connected: true,
        routes: routes.status === 'fulfilled' ? routes.value : [],
        burst: burst.status === 'fulfilled' ? burst.value : [],
        ...(queries.status === 'fulfilled' ? queries.value : { queries: [], rowsReadTotal: 0 }),
        partial: failed.length > 0,
      };
    });
  }

  /** GET /api/admin/usage (FR-A80). */
  async report(): Promise<UsageView> {
    const now = this.now();
    const today = utcDay(now);
    const [settings, stored, size] = await Promise.all([
      this.deps.settings.get(),
      this.deps.daily.since(dayMinus(today, READ_DAYS - 1)),
      this.deps.daily.databaseSize(),
    ]);
    const days = stored.filter((d) => d.day !== today);
    let todayEntry: UsageDay = stored.find((d) => d.day === today) ?? { day: today };
    let updatedAt: string | null = null;
    let liveError = false;
    const { analytics } = this.deps;
    if (analytics) {
      try {
        // Same for every admin: kept a few minutes, so opening the page often doesn't query each time.
        const live = await this.deps.cache(`usage:${today}`, async () => {
          const day: UsageDay = (await analytics.daily(today, today)).find(
            (d) => d.day === today,
          ) ?? {
            day: today,
          };
          if (this.deps.events) {
            const fresh = [day];
            mergeEvents(fresh, await this.deps.events.daily(today, today));
          }
          return { at: new Date(now).toISOString(), day };
        });
        if (live.day) todayEntry = { ...todayEntry, ...live.day };
        updatedAt = live.at;
      } catch (error) {
        liveError = true;
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'usage read failed',
            name: (error as Error).name,
            message: analyticsMessage(error),
          }),
        );
      }
    }
    if (size !== null) todayEntry = { ...todayEntry, dbSizeBytes: size };
    const report = buildUsageReport({
      plan: settings['cloudflare.plan'],
      now,
      days: [...days, todayEntry],
    });
    return { ...report, connected: analytics !== null, updatedAt, liveError };
  }
}

/**
 * Adds the app's counted events to the days: its 500s as `serverErrors` (days without one get 0),
 * and the guest / registered split of requests and 500s (D-215). The split is set only on days with
 * labelled requests, so a day from before the labels stays "not split" rather than 0.
 */
export function mergeEvents(days: UsageDay[], events: readonly EventDay[]): void {
  const byDay = new Map(events.map((e) => [e.day, e]));
  const entry = (day: string) => days.find((d) => d.day === day) ?? days[days.push({ day }) - 1]!;
  for (const d of days) d.serverErrors = byDay.get(d.day)?.server_error ?? 0;
  for (const e of events) {
    const d = entry(e.day);
    d.serverErrors = e.server_error ?? 0;
    const requests = e.split?.request;
    if (!requests) continue;
    const errors = e.split?.server_error;
    d.requestsGuest = requests.guest ?? 0;
    d.requestsRegistered = requests.registered ?? 0;
    d.serverErrorsGuest = errors?.guest ?? 0;
    d.serverErrorsRegistered = errors?.registered ?? 0;
  }
}

function minDay(a: string, b: string): string {
  return a < b ? a : b;
}
