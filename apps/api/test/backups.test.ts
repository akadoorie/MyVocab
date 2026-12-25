import { env } from 'cloudflare:test';
import { adminBackupsLiveSchema, adminBackupsSchema, type BackupReport } from '@myvocab/contracts';
import { describe, expect, it } from 'vitest';
import { createDb } from '../src/db/client';
import type { TimeTravel } from '../src/lib/cloudflare-d1';
import { createPublicCache } from '../src/lib/public-cache';
import { signReport, verifyReport } from '../src/lib/report-signature';
import { D1BackupRunRepository } from '../src/repositories/d1/backups';
import { D1SettingsRepository } from '../src/repositories/d1/settings';
import { BackupService, backupStatus, kindView } from '../src/services/backup-service';
import { SettingsService } from '../src/services/settings-service';
import { api, authed, count, seedFixtures, signIn } from './helpers';

const SECRET = 'test-backup-report-secret-0123456789abcdef';
const HOUR = 3_600_000;

const content: BackupReport = {
  kind: 'content',
  status: 'ok',
  repo: 'someone/content-repo',
  runId: '123',
  commit: 'abc1234',
  sizeBytes: 52_000,
  tables: { terms: 10, meanings: 9 },
  changes: { added: 2, edited: 1, deleted: 0 },
};

async function report(body: unknown, opts: { secret?: string; at?: number; raw?: string } = {}) {
  const text = opts.raw ?? JSON.stringify(body);
  const timestamp = String(opts.at ?? Date.now());
  return api('/internal/backups', {
    method: 'POST',
    // No Origin and no session: the signature is what counts.
    headers: {
      'Content-Type': 'application/json',
      'X-Report-Timestamp': timestamp,
      'X-Report-Signature': await signReport(opts.secret ?? SECRET, timestamp, text),
    },
    body: text,
  });
}

function service(timeTravel: TimeTravel | null, now = Date.now()) {
  const db = createDb(env.DB);
  return new BackupService({
    runs: new D1BackupRunRepository(db, env.DB),
    timeTravel,
    settings: new SettingsService(new D1SettingsRepository(db)),
    cache: createPublicCache(0),
    configured: true,
    now: () => now,
  });
}

describe('report signature', () => {
  it('accepts a fresh, matching signature only', async () => {
    const now = Date.now();
    const sig = await signReport(SECRET, String(now), '{"a":1}');
    expect(await verifyReport(SECRET, String(now), sig, '{"a":1}', now)).toBe(true);
    expect(await verifyReport(SECRET, String(now), sig, '{"a":2}', now)).toBe(false);
    expect(await verifyReport('another-secret', String(now), sig, '{"a":1}', now)).toBe(false);
    expect(await verifyReport(SECRET, String(now), sig, '{"a":1}', now + 6 * 60_000)).toBe(false);
    expect(await verifyReport(SECRET, undefined, sig, '{"a":1}', now)).toBe(false);
    expect(await verifyReport('', String(now), sig, '{"a":1}', now)).toBe(false);
  });
});

describe('POST /api/internal/backups (PRD §7.12)', () => {
  it('stores a signed report; a repeat of the same run is ignored', async () => {
    expect((await report(content)).status).toBe(204);
    expect((await report(content)).status).toBe(204);
    expect(await count('backup_runs')).toBe(1);
  });

  it('refuses a wrong signature, an old timestamp and anything that is not a report', async () => {
    expect((await report(content, { secret: 'not-the-secret-at-all-0123456789' })).status).toBe(
      403,
    );
    expect((await report(content, { at: Date.now() - 10 * 60_000 })).status).toBe(403);
    expect((await report({ ...content, note: 'text' })).status).toBe(400);
    expect((await report(null, { raw: 'not json' })).status).toBe(400);
    const unsigned = await api('/internal/backups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(content),
    });
    expect(unsigned.status).toBe(403);
    expect(await count('backup_runs')).toBe(0);
  });
});

describe('GET /api/admin/backups', () => {
  it('with nothing reported: every kind is stale and the status is red', async () => {
    const { cookie } = await signIn('admin');
    const res = await authed(cookie, '/admin/backups');
    expect(res.status).toBe(200);
    const body = adminBackupsSchema.parse(await res.json());
    expect(body.configured).toBe(true);
    expect(body.status).toBe('danger');
    expect(body.content).toMatchObject({ lastSuccess: null, last: null, stale: true });
    expect(body.timeTravel).toMatchObject({ retentionDays: 7, status: 'unknown' });
  });

  it('fresh runs: green, with the last run and the history', async () => {
    await seedFixtures();
    for (const kind of ['content', 'full', 'restoreTest'] as const) {
      expect((await report({ ...content, kind })).status).toBe(204);
    }
    const view = await service({ hasRestorePoint: async () => true }).report();
    expect(view.status).toBe('ok');
    expect(view.content.last).toMatchObject({ commit: 'abc1234', changes: { added: 2 } });
    expect(view.content.history).toHaveLength(1);
    expect(view.timeTravel.status).toBe('ok');
    // The whole-table counts are their own request, not in the report the menu's dot reads.
    expect(view).not.toHaveProperty('live');
  });

  it("GET /api/admin/backups/live: each content table's rows now, admins only", async () => {
    await seedFixtures();
    const { cookie } = await signIn('admin');
    const res = await authed(cookie, '/admin/backups/live');
    expect(res.status).toBe(200);
    const { live } = adminBackupsLiveSchema.parse(await res.json());
    expect(live.terms).toBeGreaterThan(0);
    expect(Object.keys(live)).toContain('meaning_glosses');
  });

  it('lists each backup while its copies are kept: content 90 days, learner data 30', async () => {
    const now = Date.now();
    const runs = new D1BackupRunRepository(createDb(env.DB), env.DB);
    const DAY = 24 * HOUR;
    for (const [kind, days, runId] of [
      ['content', 60, '1'],
      ['content', 91, '2'],
      ['full', 20, '3'],
      ['full', 60, '4'],
    ] as const) {
      await runs.add({ kind, status: 'ok', runId }, now - days * DAY);
    }
    const view = await service(null, now).report();
    expect(view.content.history.map((r) => r.runId)).toEqual(['1']);
    expect(view.full.history.map((r) => r.runId)).toEqual(['3']);
  });

  it('the restore point check failing turns it yellow, not red', async () => {
    const view = await service({
      hasRestorePoint: async () => {
        throw new Error('down');
      },
    }).report();
    expect(view.timeTravel.status).toBe('error');
  });
});

describe('staleness and status', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  it('a daily kind is stale after 36 hours; the restore test after 35 days', () => {
    expect(kindView('content', [], now - 30 * HOUR, now).stale).toBe(false);
    expect(kindView('content', [], now - 37 * HOUR, now).stale).toBe(true);
    expect(kindView('restoreTest', [], now - 30 * 24 * HOUR, now).stale).toBe(false);
    expect(kindView('restoreTest', [], now - 36 * 24 * HOUR, now).stale).toBe(true);
    expect(kindView('full', [], undefined, now).stale).toBe(true);
  });

  it('a failed last run is red even when the last success is recent', () => {
    const fresh = kindView('content', [], now - HOUR, now);
    const failed = {
      ...fresh,
      last: { status: 'failed' as const, at: now },
    };
    const ok = { content: fresh, full: fresh, restoreTest: fresh };
    expect(backupStatus(ok, 'ok')).toBe('ok');
    expect(backupStatus({ ...ok, full: failed }, 'ok')).toBe('danger');
    expect(backupStatus({ ...ok, restoreTest: failed }, 'ok')).toBe('warn');
    expect(backupStatus(ok, 'error')).toBe('warn');
  });
});
