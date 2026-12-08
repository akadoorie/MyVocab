import type { UsageDay } from '@myvocab/core';

/**
 * Cloudflare's Analytics GraphQL API (PRD §7.10): account totals per UTC day for the Usage page.
 * The token may only read analytics ("Account Analytics: Read"). Field names were confirmed against
 * the live schema on 2026-12-06; Cloudflare keeps 90 days and answers at most 32 days per query.
 */
export interface UsageAnalytics {
  /** One entry per UTC day from `since` to `until` (inclusive, "YYYY-MM-DD"), days with data only. */
  daily(since: string, until: string, opts?: { timeoutMs?: number }): Promise<UsageDay[]>;
}

const ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const TIMEOUT_MS = 10_000;
/** Cloudflare refuses longer ranges in one query. */
export const MAX_QUERY_DAYS = 32;
/** How far back Cloudflare keeps these datasets. */
export const RETENTION_DAYS = 90;

const QUERY = `query Usage($account: string!, $since: Date!, $until: Date!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workers: workersInvocationsAdaptive(limit: 100, filter: { date_geq: $since, date_leq: $until }) {
      dimensions { date }
      sum { requests cpuTimeUs errors }
      quantiles { cpuTimeP50 cpuTimeP99 }
    }
    stopped: workersInvocationsAdaptive(limit: 100,
      filter: { date_geq: $since, date_leq: $until, status: "exceededCpu" }) {
      dimensions { date }
      sum { requests }
    }
    d1: d1AnalyticsAdaptiveGroups(limit: 100, filter: { date_geq: $since, date_leq: $until }) {
      dimensions { date }
      sum { rowsRead rowsWritten }
      quantiles { queryBatchTimeMsP95 }
    }
    storage: d1StorageAdaptiveGroups(limit: 1000, filter: { date_geq: $since, date_leq: $until }) {
      dimensions { date databaseId }
      max { databaseSizeBytes }
    }
  } }
}`;

type Row<D, S> = { dimensions: D } & S;
type Account = {
  workers: Row<
    { date: string },
    {
      sum: { requests: number; cpuTimeUs: number; errors?: number };
      quantiles: { cpuTimeP50: number; cpuTimeP99: number };
    }
  >[];
  stopped: Row<{ date: string }, { sum: { requests: number } }>[];
  d1: Row<
    { date: string },
    { sum: { rowsRead: number; rowsWritten: number }; quantiles: { queryBatchTimeMsP95: number } }
  >[];
  storage: Row<{ date: string; databaseId: string }, { max: { databaseSizeBytes: number } }>[];
};

/** A failed read; the message never contains the token or the account id, so it can be logged. */
export class AnalyticsError extends Error {
  override name = 'AnalyticsError';
}

/** What may be logged about a failure: an AnalyticsError's message (safe by construction), else nothing. */
export function analyticsMessage(error: unknown): string | undefined {
  return error instanceof AnalyticsError ? error.message : undefined;
}

/** Merges the four datasets into one entry per day. Exported for tests. */
export function toUsageDays(account: Account): UsageDay[] {
  const days = new Map<string, UsageDay>();
  const at = (day: string) => days.get(day) ?? days.set(day, { day }).get(day)!;
  for (const r of account.workers) {
    Object.assign(at(r.dimensions.date), {
      requests: r.sum.requests,
      cfErrors: r.sum.errors ?? 0,
      cpuMs: r.sum.cpuTimeUs / 1000,
      // Cloudflare reports CPU quantiles in microseconds.
      cpuP50Ms: r.quantiles.cpuTimeP50 / 1000,
      cpuP99Ms: r.quantiles.cpuTimeP99 / 1000,
      cpuStopped: 0,
    });
  }
  for (const r of account.stopped) at(r.dimensions.date).cpuStopped = r.sum.requests;
  for (const r of account.d1) {
    Object.assign(at(r.dimensions.date), {
      rowsRead: r.sum.rowsRead,
      rowsWritten: r.sum.rowsWritten,
      dbTimeP95Ms: r.quantiles.queryBatchTimeMsP95,
    });
  }
  // The size limit is per database: the largest one counts.
  for (const r of account.storage) {
    const d = at(r.dimensions.date);
    d.dbSizeBytes = Math.max(d.dbSizeBytes ?? 0, r.max.databaseSizeBytes);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export class CloudflareUsageAnalytics implements UsageAnalytics {
  constructor(
    private readonly accountId: string,
    private readonly token: string,
    // Called through a wrapper: Workers refuse `fetch` called as another object's method.
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async daily(
    since: string,
    until: string,
    opts: { timeoutMs?: number } = {},
  ): Promise<UsageDay[]> {
    let res: Response;
    try {
      res = await this.fetcher(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: QUERY,
          variables: { account: this.accountId, since, until },
        }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
      });
    } catch (error) {
      throw new AnalyticsError(`request failed: ${(error as Error).name}`);
    }
    if (!res.ok) throw new AnalyticsError(`HTTP ${res.status}`);
    const body = (await res.json().catch(() => null)) as {
      data?: { viewer?: { accounts?: Account[] } } | null;
      errors?: { message?: string }[] | null;
    } | null;
    if (body?.errors?.length) {
      // Cloudflare's messages may name the account: masked, so the message can be logged.
      const message = (body.errors[0]?.message ?? 'error').split(this.accountId).join('<account>');
      throw new AnalyticsError(`GraphQL: ${message}`.slice(0, 200));
    }
    const account = body?.data?.viewer?.accounts?.[0];
    if (!account) throw new AnalyticsError('no account in the answer');
    return toUsageDays(account);
  }
}
