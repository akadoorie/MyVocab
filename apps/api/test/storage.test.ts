import { env } from 'cloudflare:test';
import { adminStorageSchema, type StorageReport } from '@myvocab/contracts';
import { dayMinus, tableGroup, utcDay } from '@myvocab/core';
import { describe, expect, it, vi } from 'vitest';
import { createContainer } from '../src/container';
import { createDb } from '../src/db/client';
import { signReport } from '../src/lib/report-signature';
import { D1SettingsRepository } from '../src/repositories/d1/settings';
import { D1StorageRepository, partialWhere, tableSizeSql } from '../src/repositories/d1/storage';
import { MaintenanceService } from '../src/services/maintenance-service';
import { MEASURE_AGAIN_MS, StorageService } from '../src/services/storage-service';
import { SettingsService } from '../src/services/settings-service';
import { api, authed, count, seedFixtures, signIn } from './helpers';

const SECRET = 'test-backup-report-secret-0123456789abcdef';
const DAY = 24 * 60 * 60 * 1000;

const github: StorageReport = {
  repos: [
    {
      repo: 'someone/content-repo',
      visibility: 'private',
      sizeBytes: 5_000_000,
      files: { docs: 600_000, snapshots: 300_000, '.': 100_000 },
      largestFileBytes: 200_000,
      artifacts: [
        { kind: 'full-backup', count: 12, bytes: 9_000_000 },
        { kind: 'content-backup', count: 5, bytes: 2_000_000 },
      ],
      cacheBytes: 300_000_000,
    },
    {
      repo: 'someone/code-repo',
      visibility: 'public',
      sizeBytes: 4_000_000,
      artifacts: [{ kind: 'playwright-report', count: 2, bytes: 23_000_000 }],
    },
  ],
};

async function report(body: unknown, opts: { secret?: string; raw?: string } = {}) {
  const text = opts.raw ?? JSON.stringify(body);
  const timestamp = String(Date.now());
  return api('/internal/storage', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Report-Timestamp': timestamp,
      'X-Report-Signature': await signReport(opts.secret ?? SECRET, timestamp, text),
    },
    body: text,
  });
}

function service(now: () => number, databaseSize: () => Promise<number | null> = async () => null) {
  const db = createDb(env.DB);
  return new StorageService({
    repo: new D1StorageRepository(db, env.DB),
    databaseSize,
    settings: new SettingsService(new D1SettingsRepository(db)),
    now,
  });
}

const repo = () => new D1StorageRepository(createDb(env.DB), env.DB);

describe('the database estimate (D-294)', () => {
  it('gives every table of the schema a type', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`,
    ).all<{ name: string }>();
    expect(results.length).toBeGreaterThan(25);
    expect(results.filter((r) => tableGroup(r.name) === 'other').map((r) => r.name)).toEqual([]);
  });

  it('measures every table, its rows and bytes, in three statements', async () => {
    await seedFixtures();
    const sizes = await repo().measureTables();
    const terms = sizes.find((s) => s.table === 'terms');
    expect(terms?.rows).toBe(await count('terms'));
    expect(terms?.bytes).toBeGreaterThan(0);
    expect(sizes.find((s) => s.table === 'storage_daily')).toEqual({
      table: 'storage_daily',
      rows: 0,
      bytes: 0,
    });
  });

  it('grows by the bytes added, data and index entries included', async () => {
    // Neither D1 nor local SQLite has dbstat to compare with: a known amount of data instead.
    const before = (await repo().measureTables()).find((s) => s.table === 'audit_log')!;
    const now = Date.now();
    for (let i = 0; i < 10; i += 1) {
      await env.DB.prepare(
        `INSERT INTO audit_log (action, entity_type, details, created_at) VALUES ('x', 'y', ?, ?)`,
      )
        .bind(JSON.stringify('z'.repeat(1000)), now)
        .run();
    }
    const after = (await repo().measureTables()).find((s) => s.table === 'audit_log')!;
    expect(after.rows - before.rows).toBe(10);
    // 10 × (1,002 bytes of details, 2 short texts, a time, row overhead, an index entry).
    const added = after.bytes - before.bytes;
    expect(added).toBeGreaterThan(10_100);
    expect(added).toBeLessThan(10_600);
  });

  it('counts a partial index only for the rows it holds', () => {
    expect(partialWhere('CREATE INDEX `ix` ON `terms` (`lang`) WHERE deleted_at IS NULL')).toBe(
      'deleted_at IS NULL',
    );
    expect(partialWhere('CREATE INDEX `ix` ON `terms` (`lang`)')).toBeNull();
    expect(partialWhere(null)).toBeNull();
    expect(tableSizeSql('t', ['a'], [{ columns: ['a'], where: 'a > 1' }])).toContain(
      'TOTAL(CASE WHEN a > 1 THEN',
    );
  });
});

describe('POST /api/internal/storage', () => {
  it('stores a signed report as today’s, a second one replacing it', async () => {
    expect((await report(github)).status).toBe(204);
    expect((await report(github)).status).toBe(204);
    expect(await count('storage_daily')).toBe(1);
  });

  it('refuses a wrong signature and anything that is not a report', async () => {
    expect((await report(github, { secret: 'not-the-secret-at-all-0123456789' })).status).toBe(403);
    expect((await report({ repos: [] })).status).toBe(400);
    expect((await report({ ...github, note: 'text' })).status).toBe(400);
    const named = { repos: [{ ...github.repos[1], repo: 'not a repo' }] };
    expect((await report(named)).status).toBe(400);
    expect((await report(null, { raw: 'x'.repeat(40_000) })).status).toBe(400);
    expect(await count('storage_daily')).toBe(0);
  });
});

describe('GET /api/admin/storage', () => {
  it('is for admins only', async () => {
    const learner = await signIn('user');
    expect((await authed(learner.cookie, '/admin/storage')).status).toBe(403);
    expect((await api('/admin/storage')).status).toBe(401);
  });

  it('before anything is measured: no split and GitHub not reported yet', async () => {
    const { cookie } = await signIn('admin');
    const body = adminStorageSchema.parse(await (await authed(cookie, '/admin/storage')).json());
    expect(body.database).toMatchObject({ measuredAt: null, groups: [] });
    expect(body.github).toEqual({ measuredAt: null, stale: true, repos: [] });
  });

  it('shows the database by type and each repository against its limits', async () => {
    await seedFixtures();
    expect((await report(github)).status).toBe(204);
    const { cookie } = await signIn('admin');
    const measured = await authed(cookie, '/admin/storage/measure', { method: 'POST', json: {} });
    expect(measured.status).toBe(200);
    const body = adminStorageSchema.parse(await measured.json());
    expect(body.database.measuredAt).not.toBeNull();
    expect(body.database.measureAgainAt).not.toBeNull();
    const ids = body.database.groups.map((g) => g.id);
    expect(ids[0]).toBe('vocabulary');
    expect(ids).toContain('derived');
    const content = body.github.repos[0]!;
    expect(content.size).toMatchObject({ value: 5_000_000, limit: 1e9, status: 'ok' });
    expect(content.history).toBe(4_000_000);
    expect(content.files.map((f) => f.name)).toEqual(['docs', 'snapshots', '.']);
    expect(content.artifacts?.total).toMatchObject({ value: 11_000_000, limit: 500e6 });
    expect(content.cache).toMatchObject({ value: 300_000_000, limit: 1e10 });
    const code = body.github.repos[1]!;
    // A public repository's artifacts count toward no limit.
    expect(code.artifacts?.total).toMatchObject({ limit: null, percent: null, status: 'ok' });
    expect(code).toMatchObject({ history: null, largestFile: null, cache: null });
    // Artifacts GitHub didn't list are left out, not shown as none.
    const unlisted: StorageReport = {
      repos: [{ repo: 'someone/closed-repo', visibility: 'public', sizeBytes: 10 }],
    };
    expect((await report(unlisted)).status).toBe(204);
    expect((await service(Date.now).report()).github.repos[0]?.artifacts).toBeNull();
    expect(body.github.stale).toBe(false);
  });

  it('turns amber and red as a figure nears its limit', async () => {
    const big: StorageReport = {
      repos: [
        { ...github.repos[0]!, artifacts: [{ kind: 'full-backup', count: 30, bytes: 460e6 }] },
      ],
    };
    expect((await report(big)).status).toBe(204);
    const view = await service(Date.now).report();
    expect(view.github.repos[0]!.artifacts?.total.status).toBe('danger');
    expect(view.status).toBe('danger');
    const warn: StorageReport = { repos: [{ ...github.repos[0]!, sizeBytes: 750e6 }] };
    expect((await report(warn)).status).toBe(204);
    expect((await service(Date.now).report()).status).toBe('warn');
  });
});

describe('measuring', () => {
  it('the hourly job measures once a UTC day and keeps 90 days', async () => {
    const now = Date.now();
    const old = { source: 'd1' as const, measuredAt: now - 100 * DAY, data: { tables: {} } };
    await repo().save({ ...old, day: dayMinus(utcDay(now), 100) });
    const s = service(() => now);
    expect(await s.daily()).toBe(true);
    expect(await s.daily()).toBe(false);
    const { results } = await env.DB.prepare('SELECT day FROM storage_daily').all<{
      day: string;
    }>();
    expect(results.map((r) => r.day)).toEqual([utcDay(now)]);
  });

  it('"Measure now" measures at most once in 10 minutes', async () => {
    let now = Date.now();
    const s = service(() => now);
    const first = await s.measureNow();
    now += 60_000;
    const second = await s.measureNow();
    expect(second.database.measuredAt).toBe(first.database.measuredAt);
    expect(second.database.measureAgainAt).toBe(first.database.measuredAt! + MEASURE_AGAIN_MS);
    now += MEASURE_AGAIN_MS;
    const third = await s.measureNow();
    expect(third.database.measuredAt).toBe(now);
    expect(third.database.measureAgainAt).toBe(now + MEASURE_AGAIN_MS);
  });

  it('shows each type’s change over 30 days, and the rest of the size as overhead', async () => {
    const now = Date.now();
    const today = utcDay(now);
    const day = (n: number, tables: Record<string, [number, number]>, totalBytes: number) =>
      repo().save({
        day: dayMinus(today, n),
        source: 'd1',
        measuredAt: now - n * DAY,
        data: { totalBytes, tables },
      });
    // Older than 30 days: not the one compared with.
    await day(40, { terms: [1, 10] }, 100);
    await day(20, { terms: [10, 1000], audit_log: [5, 500] }, 5000);
    await day(0, { terms: [12, 1500], audit_log: [5, 400] }, 6000);
    const view = await service(
      () => now,
      async () => 8000,
    ).report();
    const vocabulary = view.database.groups.find((g) => g.id === 'vocabulary');
    expect(vocabulary).toMatchObject({ bytes: 1500, rows: 12 });
    expect(vocabulary?.change).toEqual({ bytes: 500, since: dayMinus(today, 20) });
    expect(view.database.groups.find((g) => g.id === 'admin')?.change?.bytes).toBe(-100);
    expect(view.database.groups.at(-1)).toMatchObject({ id: 'overhead', bytes: 8000 - 1900 });
    expect(view.database.size).toMatchObject({ value: 8000, limit: 500e6, status: 'ok' });
    // The live size against the size measured 20 days ago.
    expect(view.database.change).toEqual({ bytes: 1000, since: dayMinus(today, 20) });
  });

  it('scales the estimate down when it comes out above the real size', async () => {
    const now = Date.now();
    await repo().save({
      day: utcDay(now),
      source: 'd1',
      measuredAt: now,
      data: { totalBytes: 1000, tables: { terms: [1, 1500], audit_log: [1, 500] } },
    });
    const view = await service(() => now).report();
    expect(view.database.groups.map((g) => [g.id, g.bytes])).toEqual([
      ['vocabulary', 750],
      ['admin', 250],
      ['overhead', 0],
    ]);
  });

  it('is a step of the hourly job, which carries on when it fails', async () => {
    const container = createContainer(env.DB);
    const failing = service(Date.now);
    failing.daily = async () => {
      throw new Error('boom');
    };
    const maintenance = new MaintenanceService({
      db: createDb(env.DB),
      terms: container.admin.terms,
      derived: container.derived,
      storage: failing,
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await maintenance.hourly();
    spy.mockRestore();
    expect(result.storage).toBeNull();
    expect(result).toHaveProperty('sessions');
    const ok = await new MaintenanceService({
      db: createDb(env.DB),
      terms: container.admin.terms,
      derived: container.derived,
      storage: service(Date.now),
    }).hourly();
    expect(ok.storage).toBe(true);
    expect(await count('storage_daily')).toBe(1);
  });
});
