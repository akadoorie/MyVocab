import { env } from 'cloudflare:test';
import { adminUsageDetailsSchema } from '@myvocab/contracts';
import { describe, expect, it, vi } from 'vitest';
import { routeOf } from '../src/app';
import { createDb } from '../src/db/client';
import { recordRequest } from '../src/lib/app-events';
import { AnalyticsError } from '../src/lib/cloudflare-analytics';
import { createPublicCache } from '../src/lib/public-cache';
import { CloudflareUsageDetails, type UsageDetailsSource } from '../src/lib/usage-details';
import { D1SettingsRepository } from '../src/repositories/d1/settings';
import { D1UsageDailyRepository } from '../src/repositories/d1/usage-daily';
import { SettingsService } from '../src/services/settings-service';
import { UsageService } from '../src/services/usage-service';
import { authed, signIn } from './helpers';

const NOW = Date.UTC(2026, 11, 8, 12, 0);

function fake(answer: (url: string, body: string) => unknown, status = 200) {
  const calls: { url: string; body: string; auth: string | null }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const body = String(init?.body);
    calls.push({ url: String(input), body, auth: new Headers(init?.headers).get('Authorization') });
    return Response.json(answer(String(input), body), { status });
  };
  return { calls, source: new CloudflareUsageDetails('acct', 'tok', 'db-1', fetcher) };
}

function service(details: UsageDetailsSource | null) {
  const db = createDb(env.DB);
  return new UsageService({
    analytics: null,
    details,
    daily: new D1UsageDailyRepository(db, env.DB),
    settings: new SettingsService(new D1SettingsRepository(db)),
    cache: createPublicCache(0),
    now: () => NOW,
  });
}

describe('the request data point (D-218)', () => {
  it('who, the route, the time and the burst rule; never throws', () => {
    const writes: unknown[] = [];
    recordRequest(
      { writeDataPoint: (p) => void writes.push(p) },
      { audience: 'guest', route: 'GET /api/home', durationMs: 12, rule: 'counts' },
    );
    expect(writes).toEqual([
      {
        blobs: ['request', 'guest', 'GET /api/home', 'counts'],
        doubles: [12],
        indexes: ['request'],
      },
    ]);
    const broken = {
      writeDataPoint: () => {
        throw new Error('full');
      },
    };
    expect(() =>
      recordRequest(broken, { audience: 'other', route: 'x', durationMs: 1 }),
    ).not.toThrow();
  });

  it('the route is the handler that answered, not a middleware', () => {
    expect(
      routeOf('GET', [
        { method: 'ALL', path: '/api/*' },
        { method: 'GET', path: '/api/terms/:id' },
      ]),
    ).toBe('GET /api/terms/:id');
    expect(routeOf('GET', [{ method: 'ALL', path: '/api/*' }])).toBe('other');
  });
});

describe('reading the details from Cloudflare', () => {
  it('routes: calls and times by pattern, for the days asked, only points with a route', async () => {
    const { calls, source } = fake(() => ({
      data: [{ route: 'GET /api/home', calls: '30', p50: 12.5, p95: 80 }],
    }));
    expect(await source.routes('2026-12-02', '2026-12-08')).toEqual([
      { route: 'GET /api/home', calls: 30, p50Ms: 12.5, p95Ms: 80 },
    ]);
    expect(calls[0]?.url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct/analytics_engine/sql',
    );
    expect(calls[0]?.auth).toBe('Bearer tok');
    expect(calls[0]?.body).toContain("blob3 != ''");
    expect(calls[0]?.body).toContain("toDateTime('2026-12-02 00:00:00')");
    await expect(source.routes("2026-12-02'; --", '2026-12-08')).rejects.toThrow('bad day');
  });

  it('burst: refusals per rule, split guest / registered / other, in a fixed order', async () => {
    const { source } = fake(() => ({
      data: [
        { rule: 'counts', audience: 'guest', n: 3 },
        { rule: 'practices', audience: 'registered', n: 2 },
        { rule: 'practices', audience: 'other', n: 1 },
        { rule: 'unknown', audience: 'guest', n: 9 },
      ],
    }));
    expect(await source.burst('2026-12-08', '2026-12-08')).toEqual([
      { rule: 'practices', guest: 0, registered: 2, other: 1 },
      { rule: 'counts', guest: 3, registered: 0, other: 0 },
    ]);
  });

  it('queries: the costliest statements of this database, and the total for the shares', async () => {
    const { calls, source } = fake(() => ({
      data: {
        viewer: {
          accounts: [
            {
              top: [
                {
                  count: 14,
                  sum: { rowsRead: 38_906, rowsWritten: 0, queryDurationMs: 55.2 },
                  dimensions: { query: ' SELECT  c.lang\n FROM term_cards ' },
                },
              ],
              total: [{ sum: { rowsRead: 147_550 } }],
            },
          ],
        },
      },
    }));
    expect(await source.queries('2026-12-08', '2026-12-08')).toEqual({
      queries: [
        {
          sql: 'SELECT c.lang FROM term_cards',
          calls: 14,
          rowsRead: 38_906,
          rowsWritten: 0,
          durationMs: 55.2,
        },
      ],
      rowsReadTotal: 147_550,
    });
    expect(JSON.parse(calls[0]!.body).variables).toMatchObject({ db: 'db-1' });
  });

  it("Cloudflare's errors are masked and thrown", async () => {
    const graphql = fake(() => ({ errors: [{ message: 'no access to acct' }] }));
    await expect(graphql.source.queries('2026-12-08', '2026-12-08')).rejects.toThrow(
      'GraphQL: no access to <account>',
    );
    const refused = fake(() => ({}), 403);
    await expect(refused.source.routes('2026-12-08', '2026-12-08')).rejects.toThrow('HTTP 403');
  });
});

describe('the details service', () => {
  const ok: UsageDetailsSource = {
    routes: async () => [{ route: 'GET /api/home', calls: 1, p50Ms: 1, p95Ms: 2 }],
    burst: async () => [],
    queries: async () => ({ queries: [], rowsReadTotal: 5 }),
  };

  it('not connected: says so', async () => {
    expect(await service(null).details('today')).toMatchObject({ connected: false, routes: [] });
  });

  it('today reads today only; 7 days reads the 6 days before as well', async () => {
    const ranges: string[] = [];
    const spy: UsageDetailsSource = {
      ...ok,
      routes: async (since, until) => (ranges.push(`${since}..${until}`), []),
    };
    await service(spy).details('today');
    await service(spy).details('7d');
    expect(ranges).toEqual(['2026-12-08..2026-12-08', '2026-12-02..2026-12-08']);
  });

  it('a part that fails is empty, the rest is shown, and the page is told', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await service({
      ...ok,
      queries: () => Promise.reject(new AnalyticsError('HTTP 500')),
    }).details('today');
    expect(result).toMatchObject({ connected: true, partial: true, queries: [], rowsReadTotal: 0 });
    expect(result.routes).toHaveLength(1);
    expect(JSON.stringify(log.mock.calls)).toContain('HTTP 500');
    log.mockRestore();
  });
});

describe('GET /api/admin/usage/details', () => {
  it('validates the period; without the token: not connected', async () => {
    const { cookie } = await signIn('admin');
    const res = await authed(cookie, '/admin/usage/details?range=7d');
    expect(res.status).toBe(200);
    expect(adminUsageDetailsSchema.parse(await res.json())).toMatchObject({ connected: false });
    expect((await authed(cookie, '/admin/usage/details?range=30d')).status).toBe(400);
  });
});
