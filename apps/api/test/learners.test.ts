import { env } from 'cloudflare:test';
import { adminLearnersSchema } from '@myvocab/contracts';
import { dayMinus, utcDay } from '@myvocab/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createContainer } from '../src/container';
import { D1LearnerStats } from '../src/repositories/d1/learner-stats';
import { LearnerStatsService } from '../src/services/learner-stats-service';
import { MaintenanceService } from '../src/services/maintenance-service';
import { authed, count, markKnown, seedFixtures, signIn, termId } from './helpers';

const today = () => utcDay(Date.now());
const service = () => new LearnerStatsService({ stats: new D1LearnerStats(env.DB) });

async function counter(subject: string, period: string, n: number) {
  await env.DB.prepare(
    'INSERT INTO usage_counters (subject, period, count, updated_at) VALUES (?, ?, ?, 0)',
  )
    .bind(subject, period, n)
    .run();
}
const counterValue = async (subject: string, period: string) =>
  (
    await env.DB.prepare('SELECT count FROM usage_counters WHERE subject = ? AND period = ?')
      .bind(subject, period)
      .first<{ count: number }>()
  )?.count ?? null;
const stored = async (day: string, metric: string) =>
  (
    await env.DB.prepare('SELECT value FROM learner_daily WHERE day = ? AND metric = ?')
      .bind(day, metric)
      .first<{ value: number }>()
  )?.value ?? null;

beforeEach(async () => {
  await seedFixtures();
  for (const t of ['usage_counters', 'learner_daily', 'known_term_ranks', 'user_known_terms'])
    await env.DB.prepare(`DELETE FROM ${t}`).run();
});

describe('the shared daily counters (FR-A86)', () => {
  it('count learners’ practices and known marks, one row each per day; admins’ practices aren’t counted', async () => {
    const learner = await signIn('user', 'one@learners.test');
    const start = (who: { cookie: string }) =>
      authed(who.cookie, '/practices', {
        method: 'POST',
        json: { langSource: 'en', langTarget: 'he', selection: { kind: 'all' }, size: 10 },
      });
    expect((await start(learner)).status).toBe(200);
    expect((await start(learner)).status).toBe(200);
    expect((await start(await signIn('admin'))).status).toBe(200);
    expect(await counterValue('practices:learners', `d:${today()}`)).toBe(2);

    await markKnown(learner, [
      { termId: await termId('fx-word-1'), langTarget: 'he' },
      { termId: await termId('fx-word-2'), langTarget: 'he' },
    ]);
    expect(await counterValue('known:marks', `d:${today()}`)).toBe(2);
  });

  it('the hourly cleanup keeps learners’ day counters 31 days, the rest 48 hours', async () => {
    const t = today();
    await counter('user:a', `d:${dayMinus(t, 10)}`, 5);
    await counter('user:a', `d:${dayMinus(t, 40)}`, 5);
    await counter('practices:learners', `d:${dayMinus(t, 10)}`, 3);
    await counter('practices:learners', `d:${t}`, 3);
    await counter('ip:x', `d:${dayMinus(t, 3)}`, 1);
    await counter('ip:x', `h:${dayMinus(t, 3)}T05`, 1);
    await counter('user:a', `saved:${dayMinus(t, 3)}`, 1);
    const c = createContainer(env.DB);
    await c.maintenance.hourly();
    const left = await env.DB.prepare(
      'SELECT subject, period FROM usage_counters ORDER BY subject, period',
    ).all<{ subject: string; period: string }>();
    expect(left.results).toEqual([
      { subject: 'practices:learners', period: `d:${t}` },
      { subject: 'user:a', period: `d:${dayMinus(t, 10)}` },
    ]);
  });
});

describe('the daily snapshot (FR-A86)', () => {
  it('stores yesterday’s and today’s numbers from the counters and the accounts', async () => {
    const t = today();
    const y = dayMinus(t, 1);
    await counter('user:a', `d:${t}`, 10);
    await counter('user:b', `d:${t}`, 5);
    // All given back: no cards found, not active.
    await counter('user:c', `d:${t}`, 0);
    await counter('user:a', `d:${y}`, 3);
    await counter('practices:learners', `d:${t}`, 2);
    await counter('known:marks', `d:${t}`, 4);
    await counter('ip:h1', `d:${t}`, 1);
    await counter('ip:h2', `d:${t}`, 2);
    await counter('ip:h1', `d:${y}`, 1);
    // Not counted anywhere: a block marker.
    await counter('blocked:user:a', `d:${t}`, 1);
    await signIn('user', 'new@learners.test');

    await service().snapshot();
    expect({
      active: await stored(t, 'active'),
      cards: await stored(t, 'cards'),
      practices: await stored(t, 'practices'),
      known: await stored(t, 'known'),
      guestPractices: await stored(t, 'guestPractices'),
    }).toEqual({ active: 2, cards: 15, practices: 2, known: 4, guestPractices: 3 });
    expect(await stored(t, 'signups')).toBeGreaterThanOrEqual(1);
    expect(await stored(y, 'active')).toBe(1);
    expect(await stored(y, 'guestPractices')).toBe(1);

    // A day's number never goes down (the guest counters are gone after 48 hours).
    await env.DB.prepare(`DELETE FROM usage_counters WHERE subject LIKE 'ip:%'`).run();
    await service().snapshot();
    expect(await stored(t, 'guestPractices')).toBe(3);
  });

  it('the first run fills known marks and sign-ups from what the tables still hold', async () => {
    const learner = await signIn('user', 'old@learners.test');
    const threeDaysAgo = Date.now() - 3 * 86_400_000;
    await env.DB.prepare(
      'INSERT INTO user_known_terms (user_id, term_id, lang_target, known_in_round, known_at) VALUES (?, ?, ?, 1, ?)',
    )
      .bind(learner.userId, await termId('fx-word-1'), 'he', threeDaysAgo)
      .run();
    await service().snapshot();
    expect(await stored(utcDay(threeDaysAgo), 'known')).toBe(1);
    expect(await stored(today(), 'signups')).toBeGreaterThanOrEqual(1);
  });

  it('counts the known-term lists once a day; Trash and new cards are left out', async () => {
    const one = await signIn('user', 'r1@learners.test');
    const two = await signIn('user', 'r2@learners.test');
    const w1 = await termId('fx-word-1');
    const w2 = await termId('fx-word-2');
    await markKnown(one, [
      { termId: w1, langTarget: 'he' },
      { termId: w2, langTarget: 'he' },
    ]);
    await markKnown(two, [{ termId: w1, langTarget: 'he' }]);

    // New cards: not in "known by fewest" yet.
    await service().snapshot();
    let report = await service().report();
    expect(report.mostKnown.map((r) => [r.text, r.known])).toEqual([
      ['fx-word-1', 2],
      ['fx-word-2', 1],
    ]);
    expect(report.fewestKnown).toEqual([]);
    expect(report.rankedOn).toBe(today());

    // Counted once a day: a later run the same day keeps the lists.
    await env.DB.prepare('UPDATE terms SET created_at = 0').run();
    await service().snapshot();
    expect((await service().report()).fewestKnown).toEqual([]);

    await env.DB.prepare('DELETE FROM known_term_ranks').run();
    await service().snapshot();
    report = await service().report();
    expect(report.fewestKnown.length).toBeGreaterThan(0);
    expect(report.fewestKnown[0]!.known).toBe(0);
    // Fewer than 10 cards in the fixtures: all of them, the least known first.
    const known = report.fewestKnown.map((r) => r.known);
    expect(known).toEqual([...known].sort((a, b) => a - b));
    expect(report.fewestKnown.at(-1)!.termId).toBe(w1);

    await env.DB.prepare('UPDATE terms SET deleted_at = 1 WHERE id = ?').bind(w1).run();
    expect((await service().report()).mostKnown.map((r) => r.text)).toEqual(['fx-word-2']);
  });

  it('a failed snapshot never stops the rest of the hourly job', async () => {
    const container = createContainer(env.DB);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await new MaintenanceService({
      db: container.db,
      terms: container.admin.terms,
      derived: container.derived,
      learners: { snapshot: () => Promise.reject(new Error('boom')) } as never,
    }).hourly();
    expect(result.learnerDaily).toBeNull();
    expect(result).toHaveProperty('sessions');
    spy.mockRestore();
  });
});

describe('the report (FR-A85)', () => {
  it('today live, the week and month: sums, and distinct learners for “active”', async () => {
    const t = today();
    await counter('user:a', `d:${t}`, 10);
    await counter('user:a', `d:${dayMinus(t, 2)}`, 10);
    await counter('user:b', `d:${dayMinus(t, 2)}`, 10);
    await counter('user:c', `d:${dayMinus(t, 20)}`, 10);
    await env.DB.prepare(
      `INSERT INTO learner_daily (day, metric, value, updated_at) VALUES (?, 'practices', 3, 0), (?, 'practices', 4, 0), (?, 'practices', 9, 0)`,
    )
      .bind(dayMinus(t, 2), dayMinus(t, 20), dayMinus(t, 40))
      .run();
    await counter('practices:learners', `d:${t}`, 1);

    const report = await service().report();
    const stat = (id: string) => report.stats.find((s) => s.id === id)!;
    expect(stat('active')).toMatchObject({ today: 1, week: 2, month: 3 });
    expect(stat('practices')).toMatchObject({ today: 1, week: 4, month: 8 });
    expect(stat('practices').history).toHaveLength(30);
    expect(stat('practices').history.at(-1)).toEqual({ day: t, value: 1 });
    expect(stat('practices').history[0]).toEqual({ day: dayMinus(t, 29), value: null });
    expect(report.stats.map((s) => s.id)).toEqual([
      'active',
      'signups',
      'practices',
      'cards',
      'guestPractices',
      'known',
      'signinFailures',
      'botcheckFailures',
    ]);
  });

  it('GET /api/admin/learners: the counts, and reading writes nothing', async () => {
    const admin = await signIn('admin');
    const res = await authed(admin.cookie, '/admin/learners');
    expect(res.status).toBe(200);
    const body = adminLearnersSchema.parse(await res.json());
    expect(body.registered).toBeGreaterThanOrEqual(1);
    expect(body).toMatchObject({ mostKnown: [], fewestKnown: [], rankedOn: null });
    expect(await count('learner_daily')).toBe(0);
    expect(await count('known_term_ranks')).toBe(0);
  });
});
