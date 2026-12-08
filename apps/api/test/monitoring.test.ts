import { env } from 'cloudflare:test';
import { adminStatsSchema } from '@myvocab/contracts';
import { utcDay } from '@myvocab/core';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { createContainer } from '../src/container';
import { createDb } from '../src/db/client';
import { CloudflareEventCounts, recordEvent, type EventCounts } from '../src/lib/app-events';
import { toUsageDays } from '../src/lib/cloudflare-analytics';
import { createPublicCache } from '../src/lib/public-cache';
import { D1SettingsRepository } from '../src/repositories/d1/settings';
import { D1UsageDailyRepository } from '../src/repositories/d1/usage-daily';
import { MaintenanceService } from '../src/services/maintenance-service';
import { SettingsService } from '../src/services/settings-service';
import { UsageService } from '../src/services/usage-service';
import { authed, signIn } from './helpers';

const jobRow = () =>
  env.DB.prepare('SELECT started_at, finished_at, failed FROM job_status WHERE job = ?')
    .bind('hourly')
    .first<{ started_at: number; finished_at: number; failed: string }>();

describe('app events (D-192): Analytics Engine, no D1 write', () => {
  it('a data point carries only the event name; a missing binding or a failure is ignored', () => {
    const writes: unknown[] = [];
    recordEvent({ writeDataPoint: (p) => writes.push(p) }, 'server_error');
    recordEvent({ writeDataPoint: (p) => writes.push(p) }, 'request', 'guest');
    expect(writes).toEqual([
      { blobs: ['server_error'], indexes: ['server_error'] },
      { blobs: ['request', 'guest'], indexes: ['request'] },
    ]);
    expect(() => recordEvent(undefined, 'botcheck_failed')).not.toThrow();
    expect(() =>
      recordEvent(
        {
          writeDataPoint: () => {
            throw new Error('full');
          },
        },
        'signin_error',
      ),
    ).not.toThrow();
  });

  it('reads counts per day through the SQL API, with checked days and sampling undone', async () => {
    let sent = '';
    const fetcher = (async (_url: string, init: RequestInit) => {
      sent = String(init.body);
      return Response.json({
        data: [
          { day: '2026-12-09 00:00:00', event: 'server_error', n: '3' },
          { day: '2026-12-10 00:00:00', event: 'server_error', n: 2 },
          { day: '2026-12-10 00:00:00', event: 'botcheck_failed', n: 5 },
          { day: '2026-12-10 00:00:00', event: 'something_else', n: 9 },
        ],
      });
    }) as unknown as typeof fetch;
    const counts = new CloudflareEventCounts('acc', 'token', fetcher);
    expect(await counts.daily('2026-12-09', '2026-12-10')).toEqual([
      { day: '2026-12-09', server_error: 3 },
      { day: '2026-12-10', server_error: 2, botcheck_failed: 5 },
    ]);
    expect(sent).toContain('SUM(_sample_interval)');
    expect(sent).toContain('GROUP BY day, event, audience');
    expect(sent).toContain("toDateTime('2026-12-09 00:00:00')");
    await expect(counts.daily("2026-12-09' OR 1=1 --", '2026-12-10')).rejects.toThrow('bad day');
  });

  it('counts by audience are summed into the total and kept apart in the split (D-215)', async () => {
    const fetcher = (async () =>
      Response.json({
        data: [
          { day: '2026-12-10 00:00:00', event: 'request', audience: 'guest', n: 30 },
          { day: '2026-12-10 00:00:00', event: 'request', audience: 'registered', n: 12 },
          { day: '2026-12-10 00:00:00', event: 'server_error', audience: 'other', n: 2 },
          { day: '2026-12-10 00:00:00', event: 'server_error', audience: 'guest', n: 1 },
          { day: '2026-12-10 00:00:00', event: 'server_error', audience: '', n: 4 },
        ],
      })) as unknown as typeof fetch;
    const [day] = await new CloudflareEventCounts('acc', 'token', fetcher).daily(
      '2026-12-10',
      '2026-12-10',
    );
    expect(day).toEqual({
      day: '2026-12-10',
      request: 42,
      server_error: 7,
      split: { request: { guest: 30, registered: 12 }, server_error: { guest: 1 } },
    });
  });

  it('Cloudflare’s own failed requests are read as cfErrors', () => {
    const days = toUsageDays({
      workers: [
        {
          dimensions: { date: '2026-12-10' },
          sum: { requests: 100, cpuTimeUs: 1000, errors: 4 },
          quantiles: { cpuTimeP50: 1000, cpuTimeP99: 2000 },
        },
      ],
      stopped: [],
      d1: [],
      storage: [],
    });
    expect(days[0]).toMatchObject({ day: '2026-12-10', requests: 100, cfErrors: 4 });
  });

  it('the hourly snapshot stores the app’s 500s per day as serverErrors', async () => {
    const today = utcDay(Date.now());
    const events: EventCounts = { daily: async () => [{ day: today, server_error: 7 }] };
    const db = createDb(env.DB);
    await new UsageService({
      analytics: null,
      events,
      daily: new D1UsageDailyRepository(db, env.DB),
      settings: new SettingsService(new D1SettingsRepository(db)),
      cache: createPublicCache(0),
    }).snapshot();
    const row = await env.DB.prepare(
      `SELECT value FROM usage_daily WHERE day = ? AND metric = 'serverErrors'`,
    )
      .bind(today)
      .first<{ value: number }>();
    expect(row?.value).toBe(7);
  });

  it('the snapshot stores the split only on days with labelled requests (D-215)', async () => {
    const today = utcDay(Date.now());
    const before = '2026-01-02';
    const events: EventCounts = {
      daily: async () => [
        { day: before, server_error: 3 },
        {
          day: today,
          request: 50,
          server_error: 4,
          split: { request: { guest: 30, registered: 20 }, server_error: { registered: 1 } },
        },
      ],
    };
    const db = createDb(env.DB);
    await new UsageService({
      analytics: null,
      events,
      daily: new D1UsageDailyRepository(db, env.DB),
      settings: new SettingsService(new D1SettingsRepository(db)),
      cache: createPublicCache(0),
    }).snapshot();
    const rows = await env.DB.prepare(
      `SELECT day, metric, value FROM usage_daily WHERE metric LIKE '%Guest' OR metric LIKE '%Registered' ORDER BY metric`,
    ).all<{ day: string; metric: string; value: number }>();
    expect(rows.results).toEqual([
      { day: today, metric: 'requestsGuest', value: 30 },
      { day: today, metric: 'requestsRegistered', value: 20 },
      { day: today, metric: 'serverErrorsGuest', value: 0 },
      { day: today, metric: 'serverErrorsRegistered', value: 1 },
    ]);
  });
});

describe('each request is labelled guest or registered (D-215)', () => {
  const run = async (path: string, cookie?: string) => {
    const writes: { blobs?: string[] }[] = [];
    const events = { writeDataPoint: (p: { blobs?: string[] }) => void writes.push(p) };
    await createApp().request(
      `http://localhost/api${path}`,
      cookie ? { headers: { Cookie: cookie } } : {},
      { ...env, EVENTS: events },
    );
    return writes.map((w) => w.blobs?.join(':'));
  };

  it('a guest, a signed-in learner, an ended session; admin screens and /health are not counted', async () => {
    const { cookie } = await signIn('user');
    const { cookie: admin } = await signIn('admin');
    expect(await run('/home')).toEqual(['request:guest']);
    expect(await run('/me', cookie)).toEqual(['request:registered']);
    // The session was checked and isn't there: a guest, whatever the cookie says.
    expect(await run('/me', 'better-auth.session_token=gone.gone')).toEqual(['request:guest']);
    expect(await run('/admin/stats', admin)).toEqual([]);
    expect(await run('/health')).toEqual([]);
  });
});

describe('the hourly job’s last run (FR-A2)', () => {
  it('each run is recorded; the Dashboard counts include it', async () => {
    const before = Date.now();
    await createContainer(env.DB).maintenance.hourly();
    const row = await jobRow();
    expect(row!.started_at).toBeGreaterThanOrEqual(before);
    expect(row!.finished_at).toBeGreaterThanOrEqual(row!.started_at);
    expect(JSON.parse(row!.failed)).toEqual([]);
    const { cookie } = await signIn('admin');
    const stats = adminStatsSchema.parse(await (await authed(cookie, '/admin/stats')).json());
    expect(stats.hourlyJob).toMatchObject({ failed: [] });
  });

  it('a failing step is named; a step that throws still records the run', async () => {
    const container = createContainer(env.DB);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = {
      snapshot: async () => {
        throw new Error('down');
      },
    } as unknown as UsageService;
    await new MaintenanceService({
      db: container.db,
      terms: container.admin.terms,
      derived: container.derived,
      usage: broken,
    }).hourly();
    expect(JSON.parse((await jobRow())!.failed)).toEqual(['usage']);
    const throwing = {
      purgeExpired: async () => {
        throw new Error('purge failed');
      },
    } as unknown as typeof container.admin.terms;
    await expect(
      new MaintenanceService({
        db: container.db,
        terms: throwing,
        derived: container.derived,
      }).hourly(),
    ).rejects.toThrow('purge failed');
    expect(JSON.parse((await jobRow())!.failed)).toEqual(['cleanup']);
    vi.restoreAllMocks();
  });
});

describe('failed sign-ins and bot checks on the Learners page (D-193)', () => {
  it('the snapshot stores them from the counted events; without events nothing is stored', async () => {
    const { D1LearnerStats } = await import('../src/repositories/d1/learner-stats');
    const { LearnerStatsService } = await import('../src/services/learner-stats-service');
    const today = utcDay(Date.now());
    const events: EventCounts = {
      daily: async () => [{ day: today, signin_error: 2, signin_refused: 1, botcheck_failed: 4 }],
    };
    await new LearnerStatsService({ stats: new D1LearnerStats(env.DB), events }).snapshot();
    const value = async (metric: string) =>
      (
        await env.DB.prepare('SELECT value FROM learner_daily WHERE day = ? AND metric = ?')
          .bind(today, metric)
          .first<{ value: number }>()
      )?.value ?? null;
    expect(await value('signinFailures')).toBe(3);
    expect(await value('botcheckFailures')).toBe(4);
    await env.DB.prepare(`DELETE FROM learner_daily WHERE metric = 'signinFailures'`).run();
    await new LearnerStatsService({ stats: new D1LearnerStats(env.DB), events: null }).snapshot();
    expect(await value('signinFailures')).toBeNull();
  });
});
