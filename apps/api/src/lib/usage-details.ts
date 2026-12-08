import { BURST_RULES, type AdminUsageDetails, type BurstRule } from '@myvocab/contracts';
import { AUDIENCES, EVENTS_DATASET } from './app-events';
import { AnalyticsError } from './cloudflare-analytics';

/**
 * The Usage page's details (PRD FR-A84b–c, D-218), read with the analytics token:
 * - routes and burst refusals from the app's own request data points (Analytics Engine SQL);
 * - the costliest database statements from Cloudflare's per-query D1 statistics (GraphQL).
 * Read-only; errors carry no token and no account id.
 */
export interface UsageDetailsSource {
  routes(since: string, until: string): Promise<AdminUsageDetails['routes']>;
  burst(since: string, until: string): Promise<AdminUsageDetails['burst']>;
  queries(
    since: string,
    until: string,
  ): Promise<{ queries: AdminUsageDetails['queries']; rowsReadTotal: number }>;
}

const SQL_ENDPOINT = (account: string) =>
  `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`;
const GRAPHQL_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIMEOUT_MS = 10_000;
/** Rows in each table: enough to see what matters. */
export const ROUTE_LIMIT = 40;
export const QUERY_LIMIT = 15;

/** The day range as an SQL condition; days are checked, so they can't change the query. */
function between(since: string, until: string): string {
  if (!DAY.test(since) || !DAY.test(until)) throw new Error('usage details: bad day');
  return (
    `timestamp >= toDateTime('${since} 00:00:00') ` +
    `AND timestamp < toDateTime('${until} 00:00:00') + INTERVAL '1' DAY`
  );
}

const QUERIES = `query Queries($account: string!, $since: Date!, $until: Date!, $db: string!) {
  viewer { accounts(filter: { accountTag: $account }) {
    top: d1QueriesAdaptiveGroups(limit: ${QUERY_LIMIT},
      filter: { date_geq: $since, date_leq: $until, databaseId: $db }, orderBy: [sum_rowsRead_DESC]) {
      count
      sum { rowsRead rowsWritten queryDurationMs }
      dimensions { query }
    }
    total: d1QueriesAdaptiveGroups(limit: 1,
      filter: { date_geq: $since, date_leq: $until, databaseId: $db }) {
      sum { rowsRead }
    }
  } }
}`;

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export class CloudflareUsageDetails implements UsageDetailsSource {
  constructor(
    private readonly accountId: string,
    private readonly token: string,
    private readonly databaseId: string,
    // Called through a wrapper: Workers refuse `fetch` called as another object's method.
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async routes(since: string, until: string): Promise<AdminUsageDetails['routes']> {
    // Data points from before D-218 have no route (blob3 empty): left out.
    const rows = await this.sql(
      `SELECT blob3 AS route, SUM(_sample_interval) AS calls, ` +
        `quantileExactWeighted(0.5)(double1, _sample_interval) AS p50, ` +
        `quantileExactWeighted(0.95)(double1, _sample_interval) AS p95 ` +
        `FROM ${EVENTS_DATASET} WHERE blob1 = 'request' AND blob3 != '' AND ${between(since, until)} ` +
        `GROUP BY route ORDER BY calls DESC LIMIT ${ROUTE_LIMIT} FORMAT JSON`,
    );
    return rows.map((r) => ({
      route: String(r.route),
      calls: n(r.calls),
      p50Ms: n(r.p50),
      p95Ms: n(r.p95),
    }));
  }

  async burst(since: string, until: string): Promise<AdminUsageDetails['burst']> {
    const rows = await this.sql(
      `SELECT blob4 AS rule, blob2 AS audience, SUM(_sample_interval) AS n ` +
        `FROM ${EVENTS_DATASET} WHERE blob1 = 'request' AND blob4 != '' AND ${between(since, until)} ` +
        `GROUP BY rule, audience FORMAT JSON`,
    );
    const known = new Set<string>(BURST_RULES);
    const audiences = new Set<string>(AUDIENCES);
    const byRule = new Map<BurstRule, AdminUsageDetails['burst'][number]>();
    for (const r of rows) {
      const rule = String(r.rule);
      if (!known.has(rule)) continue;
      const entry =
        byRule.get(rule as BurstRule) ??
        byRule
          .set(rule as BurstRule, { rule: rule as BurstRule, guest: 0, registered: 0, other: 0 })
          .get(rule as BurstRule)!;
      const audience = String(r.audience);
      const key = audiences.has(audience) ? (audience as 'guest' | 'registered') : 'other';
      entry[key] += n(r.n);
    }
    return BURST_RULES.flatMap((rule) => byRule.get(rule) ?? []);
  }

  async queries(since: string, until: string) {
    if (!DAY.test(since) || !DAY.test(until)) throw new Error('usage details: bad day');
    const res = await this.call(GRAPHQL_ENDPOINT, {
      'Content-Type': 'application/json',
      body: JSON.stringify({
        query: QUERIES,
        variables: { account: this.accountId, since, until, db: this.databaseId },
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      data?: {
        viewer?: {
          accounts?: {
            top?: {
              count: number;
              sum: { rowsRead: number; rowsWritten: number; queryDurationMs: number };
              dimensions: { query: string };
            }[];
            total?: { sum: { rowsRead: number } }[];
          }[];
        };
      } | null;
      errors?: { message?: string }[] | null;
    } | null;
    if (body?.errors?.length) {
      const message = (body.errors[0]?.message ?? 'error').split(this.accountId).join('<account>');
      throw new AnalyticsError(`GraphQL: ${message}`.slice(0, 200));
    }
    const account = body?.data?.viewer?.accounts?.[0];
    if (!account) throw new AnalyticsError('no account in the answer');
    return {
      queries: (account.top ?? []).map((g) => ({
        // One line, trimmed: the statement's shape is enough to find it in the code.
        sql: g.dimensions.query.replace(/\s+/g, ' ').trim().slice(0, 1000),
        calls: n(g.count),
        rowsRead: n(g.sum.rowsRead),
        rowsWritten: n(g.sum.rowsWritten),
        durationMs: n(g.sum.queryDurationMs),
      })),
      rowsReadTotal: n(account.total?.[0]?.sum.rowsRead),
    };
  }

  private async sql(query: string): Promise<Record<string, unknown>[]> {
    const res = await this.call(SQL_ENDPOINT(this.accountId), { body: query });
    const body = (await res.json().catch(() => null)) as {
      data?: Record<string, unknown>[];
    } | null;
    return body?.data ?? [];
  }

  private async call(
    url: string,
    { body, ...headers }: { body: string } & Record<string, string>,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, ...headers },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new AnalyticsError(`request failed: ${(error as Error).name}`);
    }
    if (!res.ok) throw new AnalyticsError(`HTTP ${res.status}`);
    return res;
  }
}
