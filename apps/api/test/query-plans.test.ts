import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import { D1LearnerStats } from '../src/repositories/d1/learner-stats';
import { markKnown, saveCards, seedFixtures, signIn, termId, topicId } from './helpers';

/**
 * PRD §11.2 rule 1, plan phase 3: the frequent queries (practice start, counts, known and saved
 * lists, the progress request, the admin Terms list) never read a whole large table. Every query
 * they run is captured and checked with EXPLAIN QUERY PLAN.
 */

type Captured = { sql: string; params: unknown[] };

/** A D1 binding that records every statement it runs (batches included). */
function recording(d1: D1Database, log: Captured[]): D1Database {
  const real = new WeakMap<object, { stmt: D1PreparedStatement; sql: string; params: unknown[] }>();
  const wrap = (stmt: D1PreparedStatement, sql: string, params: unknown[]): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') return (...args: unknown[]) => wrap(target.bind(...args), sql, args);
        if (prop === 'all' || prop === 'first' || prop === 'run' || prop === 'raw') {
          return (...args: unknown[]) => {
            log.push({ sql, params });
            return (target[prop] as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function'
          ? (value as (...a: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    real.set(proxy, { stmt, sql, params });
    return proxy;
  };
  return new Proxy(d1, {
    get(target, prop) {
      if (prop === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql, []);
      if (prop === 'batch') {
        return (stmts: D1PreparedStatement[]) =>
          target.batch(
            stmts.map((s) => {
              const r = real.get(s);
              if (!r) return s;
              log.push({ sql: r.sql, params: r.params });
              return r.stmt;
            }),
          );
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/** Tables that grow with the vocabulary or the learners: never read in full. */
const LARGE = [
  'terms',
  'meanings',
  'meaning_glosses',
  'term_meanings',
  'term_topics',
  'user_known_terms',
  'user_saved_cards',
  'term_cards',
  'practice_pool',
  'practice_counts',
  'term_search_words',
  'usage_counters',
  'usage_daily',
  'learner_daily',
  'user',
  'session',
];

async function fullScans(log: Captured[]): Promise<string[]> {
  const found = new Set<string>();
  for (const { sql, params } of log) {
    if (!/^\s*(select|with)\b/i.test(sql)) continue;
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ id: number; parent: number; detail: string }>();
    // A given list (json_each) placed inside another loop is read again for every outer row (the
    // rehearsal found the saved check reading the learner's saved rows × the practice's cards).
    const searched = new Set<number>();
    for (const { parent, detail } of plan.results) {
      if (/^SEARCH /.test(detail)) searched.add(parent);
      else if (/^SCAN (?:json_each|j)\b.*VIRTUAL TABLE/.test(detail) && searched.has(parent))
        found.add(`nested list: ${detail}  ←  ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
    }
    for (const { detail } of plan.results) {
      // "SCAN x" reads every row of x (with or without an index); "SEARCH x" uses a key.
      const m = /^SCAN (\w+)(?: AS \w+)?/.exec(detail);
      // A key on the direction alone still reads every card of the direction (the rehearsal found
      // the known count doing that): the pool is read by topic and random key, or by term.
      const wholeDirection =
        /^SEARCH (?:practice_pool|p) USING PRIMARY KEY \(lang_source=\? AND lang_target=\?\)/.test(
          detail,
        );
      if ((m && LARGE.includes(m[1]!)) || wholeDirection)
        found.add(`${detail}  ←  ${sql.replace(/\s+/g, ' ').slice(0, 160)}`);
    }
  }
  return [...found];
}

beforeEach(seedFixtures);

describe('query plans of the frequent requests', () => {
  it('the Dashboard counts its unused data through partial indexes, reading only those terms (D-301)', async () => {
    const plan = async (query: string) =>
      (await env.DB.prepare(`EXPLAIN QUERY PLAN ${query}`).all<{ detail: string }>()).results
        .map((r) => r.detail)
        .join(' | ');
    expect(
      await plan(
        'SELECT is_card, COUNT(*) FROM terms WHERE on_no_card = 1 AND deleted_at IS NULL GROUP BY is_card',
      ),
    ).toMatch(/USING (?:COVERING )?INDEX ix_terms_on_no_card/);
    expect(
      await plan(
        'SELECT COUNT(*) FROM terms WHERE unused_meanings > 0 AND on_no_card = 0 AND deleted_at IS NULL',
      ),
    ).toMatch(/USING (?:COVERING )?INDEX ix_terms_unused_meanings/);
  });

  it('use keys and indexes, never a full scan of a large table', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    await markKnown(learner, [{ termId: one, langTarget: 'he' }]);
    await saveCards(learner, [{ termId: await termId('fx-word-2'), langTarget: 'he' }]);

    const log: Captured[] = [];
    const c = createContainer(recording(env.DB, log), {
      TURNSTILE_SECRET_KEY: 'x',
      turnstileHostname: null,
      ownerEmails: new Set(),
      PRACTICE_TOKEN_SECRET: env.PRACTICE_TOKEN_SECRET,
      PUBLIC_CACHE_SECONDS: 0,
    });
    const requester = { kind: 'learner' as const, userId: learner.userId, isAdmin: false };
    const base = { langSource: 'en', langTarget: 'he', size: 10 };

    await c.practices.counts('en', 'he', requester);
    await c.practices.counts('en', 'he', { kind: 'guest', ipHash: 'h', ip: null });
    const practice = await c.practices.start({ ...base, selection: { kind: 'all' } }, requester);
    await c.practices.start(
      { ...base, selection: { kind: 'topic', topicId: await topicId('home') } },
      requester,
    );
    // The built-in "Other": the terms with no topic, dealt from the pool like any topic.
    const other = await topicId('other');
    await c.practices.start({ ...base, selection: { kind: 'topic', topicId: other } }, requester);
    await c.practices.start({ ...base, selection: { kind: 'saved' } }, requester);
    // The sample set (what guests play), picked from the ready cards (D-296).
    await c.practices.start(
      { ...base, selection: { kind: 'all' }, sample: true },
      { ...requester, isAdmin: true },
    );
    await c.learner.progress(learner.userId, {
      practiceToken: practice.practiceToken!,
      known: practice.cards
        .slice(0, 2)
        .map((x) => ({ termId: x.termId, langTarget: 'he', round: 1 })),
      saved: practice.cards
        .slice(2, 3)
        .map((x) => ({ termId: x.termId, langTarget: 'he', saved: true })),
      unknown: practice.cards.slice(3, 4).map((x) => ({ termId: x.termId, langTarget: 'he' })),
    });
    for (const sort of ['newest', 'oldest', 'az'] as const) {
      await c.learner.listKnown(learner.userId, { sort });
      await c.learner.listSaved(learner.userId, { sort });
    }
    await c.learner.listKnown(learner.userId, { sort: 'newest', q: 'word', langTarget: 'he' });
    await c.learner.listKnown(learner.userId, { sort: 'newest', topicId: other });
    await c.admin.terms.list({ sort: 'updated' });
    await c.admin.terms.list({ sort: 'text', lang: 'en', q: 'word' });
    await c.admin.terms.list({ sort: 'saved', gap: 'on_no_card' });
    await c.admin.terms.list({ sort: 'updated', gap: 'unused_meaning' });
    await c.admin.terms.list({ sort: 'updated', gap: 'not_playable:he' });
    await c.admin.terms.list({ sort: 'updated', topicId: other });
    await c.admin.terms.get(one);
    await c.usage.snapshot();
    await c.usage.report();
    // The Learners page's hourly counts and its week and month (the known-term lists run once a
    // day and read every mark on purpose; the registered count is the Dashboard's).
    const stats = new D1LearnerStats(recording(env.DB, log));
    await stats.dayCounts('2026-12-06');
    await stats.activeBetween('2026-11-07', '2026-12-06');
    await stats.since('2026-11-07');
    await stats.ranks();

    expect(log.length).toBeGreaterThan(20);
    // The check itself works: a query on an unindexed column is reported.
    expect(
      await fullScans([{ sql: 'SELECT id FROM terms WHERE literal = ?', params: ['{}'] }]),
    ).toHaveLength(1);
    expect(await fullScans(log)).toEqual([]);
  });
});
