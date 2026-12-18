import { env } from 'cloudflare:test';
import { adminUsageSchema } from '@myvocab/contracts';
import { dayMinus, type UsageDay } from '@myvocab/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createContainer } from '../src/container';
import { createDb } from '../src/db/client';
import {
  AnalyticsError,
  CloudflareUsageAnalytics,
  toUsageDays,
  type UsageAnalytics,
} from '../src/lib/cloudflare-analytics';
import { createPublicCache } from '../src/lib/public-cache';
import { D1SettingsRepository } from '../src/repositories/d1/settings';
import { D1UsageDailyRepository } from '../src/repositories/d1/usage-daily';
import { MaintenanceService } from '../src/services/maintenance-service';
import { SettingsService } from '../src/services/settings-service';
import { SNAPSHOT_TIMEOUT_MS, UsageService } from '../src/services/usage-service';
import { authed, count, setSetting, signIn } from './helpers';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const TODAY = '2026-12-10';

/** A stand-in for Cloudflare: one day of numbers per requested day, and the ranges asked for. */
function fakeAnalytics(perDay: (day: string) => Omit<UsageDay, 'day'> = () => ({ requests: 10 })) {
  const calls: [string, string][] = [];
  const analytics: UsageAnalytics = {
    daily: async (since, until) => {
      calls.push([since, until]);
      const days: UsageDay[] = [];
      for (let d = since; d <= until; d = dayMinus(d, -1)) days.push({ day: d, ...perDay(d) });
      return days;
    },
  };
  return { analytics, calls };
}

function service(analytics: UsageAnalytics | null) {
  const db = createDb(env.DB);
  return new UsageService({
    analytics,
    daily: new D1UsageDailyRepository(db, env.DB),
    settings: new SettingsService(new D1SettingsRepository(db)),
    cache: createPublicCache(0),
    now: () => NOW,
  });
}

const stored = async (metric: string) =>
  (
    await env.DB.prepare('SELECT day, value FROM usage_daily WHERE metric = ? ORDER BY day')
      .bind(metric)
      .all<{ day: string; value: number }>()
  ).results;

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM usage_daily').run();
});

describe('the daily snapshot (FR-A83)', () => {
  it('the first run fills what Cloudflare keeps, in ranges of at most 32 days', async () => {
    const { analytics, calls } = fakeAnalytics();
    await service(analytics).snapshot();
    expect(calls[0]![0]).toBe(dayMinus(TODAY, 88));
    expect(calls.at(-1)![1]).toBe(TODAY);
    for (const [since, until] of calls) {
      const span = (Date.parse(until) - Date.parse(since)) / 86_400_000 + 1;
      expect(span).toBeLessThanOrEqual(32);
    }
    // The ranges follow each other without gaps or overlaps.
    for (let i = 1; i < calls.length; i++)
      expect(calls[i]![0]).toBe(dayMinus(calls[i - 1]![1], -1));
    expect(await stored('requests')).toHaveLength(89);
  });

  it('later runs read only yesterday and today, replacing their numbers', async () => {
    const first = fakeAnalytics();
    await service(first.analytics).snapshot();
    const later = fakeAnalytics(() => ({ requests: 99 }));
    await service(later.analytics).snapshot();
    expect(later.calls).toEqual([[dayMinus(TODAY, 1), TODAY]]);
    const rows = await stored('requests');
    expect(rows).toHaveLength(89);
    expect(rows.slice(-2).map((r) => r.value)).toEqual([99, 99]);
    expect(rows[0]!.value).toBe(10);
  });

  it('waits longer than the page and tries once more when Cloudflare is slow (D-217)', async () => {
    const timeouts: (number | undefined)[] = [];
    let tries = 0;
    const flaky: UsageAnalytics = {
      daily: async (since, until, opts) => {
        timeouts.push(opts?.timeoutMs);
        if (++tries === 1) throw new AnalyticsError('request failed: TimeoutError');
        return [{ day: until, requests: 7 }];
      },
    };
    await service(flaky).snapshot(); // first run: several ranges; the first one needs a retry
    expect(timeouts[0]).toBe(SNAPSHOT_TIMEOUT_MS);
    expect(timeouts[1]).toBe(SNAPSHOT_TIMEOUT_MS);
    expect((await stored('requests')).at(-1)).toEqual({ day: TODAY, value: 7 });
  });

  it('stores the database size even without the analytics token', async () => {
    const written = await service(null).snapshot();
    expect(written).toBe(1);
    const size = await stored('dbSizeBytes');
    expect(size).toEqual([{ day: TODAY, value: expect.any(Number) }]);
    expect(size[0]!.value).toBeGreaterThan(0);
  });

  it('a failed snapshot never stops the rest of the hourly job', async () => {
    const container = createContainer(env.DB);
    const broken = service({
      daily: () => Promise.reject(new AnalyticsError('HTTP 500')),
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await new MaintenanceService({
      db: container.db,
      terms: container.admin.terms,
      derived: container.derived,
      usage: broken,
    }).hourly();
    expect(result.usageDaily).toBeNull();
    expect(result).toHaveProperty('sessions');
    // Each step's time is logged with the result, to see which one grows (D-217).
    expect(Object.keys(result.ms)).toEqual([
      'purge',
      'derived',
      'cleanup',
      'usage',
      'learners',
      'storage',
    ]);
    // The client's own message is logged (it never holds the token or the account id).
    expect(JSON.stringify(spy.mock.calls)).toContain('HTTP 500');
    spy.mockRestore();
  });
});

describe('the report (FR-A80)', () => {
  it('adds today live to the stored days and uses the plan setting', async () => {
    const db = createDb(env.DB);
    await new D1UsageDailyRepository(db, env.DB).upsert(
      [{ day: dayMinus(TODAY, 1), requests: 1_000 }],
      NOW,
    );
    const { analytics } = fakeAnalytics(() => ({ requests: 60_000, cpuStopped: 0 }));
    const free = await service(analytics).report();
    const requests = free.meters.find((m) => m.id === 'requests')!;
    expect(requests).toMatchObject({ value: 60_000, limit: 100_000, status: 'danger' });
    expect(requests.history.at(-2)).toEqual({ day: dayMinus(TODAY, 1), value: 1_000, split: null });
    expect(free).toMatchObject({ plan: 'free', connected: true, liveError: false });
    expect(free.updatedAt).toBe(new Date(NOW).toISOString());

    await setSetting('cloudflare.plan', 'paid');
    const paid = await service(analytics).report();
    expect(paid.plan).toBe('paid');
    expect(paid.meters.find((m) => m.id === 'requests')!.period).toBe('month');
  });

  it('shows the stored numbers when Cloudflare can’t be read', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await service({
      daily: () => Promise.reject(new AnalyticsError('HTTP 503')),
    }).report();
    expect(report).toMatchObject({ connected: true, liveError: true, updatedAt: null });
    spy.mockRestore();
  });

  it('GET /api/admin/usage without the token: not connected, the database size measured', async () => {
    const admin = await signIn('admin');
    const res = await authed(admin.cookie, '/admin/usage');
    expect(res.status).toBe(200);
    const body = adminUsageSchema.parse(await res.json());
    expect(body).toMatchObject({ connected: false, liveError: false, updatedAt: null });
    expect(body.meters.find((m) => m.id === 'dbSize')!.value).toBeGreaterThan(0);
    // Reading the page writes nothing.
    expect(await count('usage_daily')).toBe(0);
  });
});

describe('the Cloudflare client', () => {
  const account = {
    workers: [
      {
        dimensions: { date: '2026-12-05' },
        sum: { requests: 727, cpuTimeUs: 12_264_973 },
        quantiles: { cpuTimeP50: 10_402, cpuTimeP99: 77_874 },
      },
    ],
    stopped: [{ dimensions: { date: '2026-12-05' }, sum: { requests: 2 } }],
    d1: [
      {
        dimensions: { date: '2026-12-05' },
        sum: { rowsRead: 177_728, rowsWritten: 4_129 },
        quantiles: { queryBatchTimeMsP95: 0.76 },
      },
    ],
    storage: [
      {
        dimensions: { date: '2026-12-05', databaseId: 'a' },
        max: { databaseSizeBytes: 1_478_656 },
      },
      { dimensions: { date: '2026-12-05', databaseId: 'b' }, max: { databaseSizeBytes: 9_000 } },
    ],
  };

  it('merges the datasets into one entry per day (CPU from µs to ms, the largest database)', () => {
    expect(toUsageDays(account)).toEqual([
      {
        day: '2026-12-05',
        requests: 727,
        // No failed requests in this answer.
        cfErrors: 0,
        cpuMs: 12_264.973,
        cpuP50Ms: 10.402,
        cpuP99Ms: 77.874,
        cpuStopped: 2,
        rowsRead: 177_728,
        rowsWritten: 4_129,
        dbTimeP95Ms: 0.76,
        dbSizeBytes: 1_478_656,
      },
    ]);
  });

  it('sends the token only in the header and never puts it in an error', async () => {
    const seen: RequestInit[] = [];
    const ok = new CloudflareUsageAnalytics('acct', 'secret-token', async (_url, init) => {
      seen.push(init!);
      return Response.json({ data: { viewer: { accounts: [account] } } });
    });
    expect(await ok.daily('2026-12-05', '2026-12-05')).toHaveLength(1);
    expect(new Headers(seen[0]!.headers).get('Authorization')).toBe('Bearer secret-token');
    expect(String(seen[0]!.body)).not.toContain('secret-token');

    const failing = [
      async () => new Response('nope', { status: 403 }),
      async () => Response.json({ errors: [{ message: 'account "acct" cannot request this' }] }),
      async () => Response.json({ data: { viewer: { accounts: [] } } }),
      async () => {
        throw new TypeError('network');
      },
    ];
    for (const fetcher of failing) {
      const client = new CloudflareUsageAnalytics('acct', 'secret-token', fetcher);
      const error = await client.daily('2026-12-05', '2026-12-05').catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AnalyticsError);
      expect((error as Error).message).not.toContain('secret-token');
      expect((error as Error).message).not.toMatch(/\bacct\b/);
    }
  });
});
