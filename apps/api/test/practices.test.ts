import { env } from 'cloudflare:test';
import {
  errorResponseSchema,
  homeResponseSchema,
  practiceCountsSchema,
  startPracticeResponseSchema,
} from '@myvocab/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyPracticeToken } from '../src/auth/practice-token';
import { loadConfig } from '../src/config';
import { createContainer } from '../src/container';
import { createDb } from '../src/db/client';
import { D1PracticePool } from '../src/repositories/d1/practice-pool';
import {
  api,
  authed,
  count,
  markKnown,
  mockTurnstile,
  postJson,
  rebuildDerived,
  saveCards,
  seedFixtures,
  setSetting,
  signIn,
  termId,
  topicId,
} from './helpers';

beforeEach(seedFixtures);
afterEach(() => vi.restoreAllMocks());

const guestBody = {
  langSource: 'en',
  langTarget: 'he',
  selection: { kind: 'all' as const },
  turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
};
const errorCode = async (res: Response) => errorResponseSchema.parse(await res.json()).error.code;
const counts = async (q: string, cookie?: string) => {
  const path = `/practices/counts?${q}`;
  const res = cookie ? await authed(cookie, path) : await api(path);
  expect(res.status).toBe(200);
  return practiceCountsSchema.parse(await res.json());
};
const start = async (cookie: string, body: Record<string, unknown>) => {
  const res = await authed(cookie, '/practices', { method: 'POST', json: body });
  expect(res.status, await res.clone().text()).toBe(200);
  return startPracticeResponseSchema.parse(await res.json());
};

describe('GET /api/home', () => {
  it('returns the defaults, settings, languages, topics and the default direction’s counts', async () => {
    const res = await api('/home');
    expect(res.status).toBe(200);
    const home = homeResponseSchema.parse(await res.json());
    expect(home.defaults).toEqual({ langSource: 'en', langTarget: 'he', topicId: null, size: 10 });
    expect(home.languages.map((l) => [l.code, l.dir])).toEqual([
      ['en', 'ltr'],
      ['he', 'rtl'],
    ]);
    expect(home.sizeOptions).toEqual([10, 20, 30, 40, 50]);
    expect(home.guest).toEqual({ enabled: true, practiceSize: 5 });
    expect(home.saved).toEqual({ enabled: true });
    // "Expressions (except Idioms)" comes with migration 0007 (D-046), "Other" (built in, last)
    // with migration 0025.
    expect(home.topics.map((c) => c.slug).sort()).toEqual([
      'expressions',
      'home',
      'nature',
      'other',
    ]);
    expect(home.topics.at(-1)?.slug).toBe('other');
    expect(home.turnstileSiteKey).toBeTruthy();
    expect(home.user).toBeNull();
    expect(home.direction).toEqual({ langSource: 'en', langTarget: 'he' });
    expect(home.counts).toEqual(await counts('langSource=en&langTarget=he'));
    expect(home.counts.saved).toBeNull(); // guests have no saved cards
  });

  it('answers for the asked direction, and includes the signed-in user', async () => {
    const learner = await signIn();
    const home = homeResponseSchema.parse(
      await (await authed(learner.cookie, '/home?langSource=he&langTarget=en')).json(),
    );
    expect(home.direction).toEqual({ langSource: 'he', langTarget: 'en' });
    expect(home.counts.all).toBe(1);
    expect(home.counts.saved).toBe(0);
    expect(home.user?.id).toBe(learner.userId);
  });

  it('applies stored settings and ignores invalid stored values', async () => {
    await setSetting('defaults.topicId', await topicId('home'));
    await setSetting('practice.defaultSize', 'not a number');
    const home = homeResponseSchema.parse(await (await api('/home')).json());
    expect(home.defaults.topicId).toBe(await topicId('home'));
    expect(home.defaults.size).toBe(10);
  });

  it('rejects unknown languages and fields', async () => {
    expect((await api('/home?langSource=fr&langTarget=he')).status).toBe(400);
    expect((await api('/home?extra=1')).status).toBe(400);
  });
});

describe('GET /api/practices/counts', () => {
  it('counts playable cards per direction, topic and sample set', async () => {
    const enHe = await counts('langSource=en&langTarget=he');
    // Not the term that isn't a card, not fx-word-4 (gloss only), not the translations.
    expect(enHe).toMatchObject({ all: 7, sample: 7, saved: null });
    expect(enHe.topics[String(await topicId('home'))]).toBe(3);
    expect(enHe.topics[String(await topicId('nature'))]).toBe(2);
    expect((await counts('langSource=en&langTarget=en')).all).toBe(7); // gloss: not fx-word-3
    expect((await counts('langSource=he&langTarget=en')).all).toBe(1);
    expect((await counts('langSource=he&langTarget=he')).all).toBe(1);
  });

  it('follows content changes: Trash, Card: No, a new translation', async () => {
    const c = createContainer(env.DB);
    const admin = await signIn('admin', 'boss@example.test');
    const actor = { userId: admin.userId, email: 'boss@example.test' };
    await c.admin.terms.trash(await termId('fx-word-1'), actor);
    expect((await counts('langSource=en&langTarget=he')).all).toBe(6);
    // A Hebrew translation becomes a card: it plays HE → EN.
    const he = await c.admin.terms.get(await termId('מילה-3'));
    await c.admin.terms.update(he.termId, { version: he.version, isCard: true }, actor);
    expect((await counts('langSource=he&langTarget=en')).all).toBe(2);
    // fx-word-4 gets a Hebrew translation: it plays EN → HE.
    const four = await c.admin.terms.get(await termId('fx-word-4'));
    await c.admin.terms.addMeaningTerm(
      four.meanings[0]!.meaningId,
      { lang: 'he', text: 'מילה-4' },
      actor,
    );
    expect((await counts('langSource=en&langTarget=he')).all).toBe(7);
  });

  it('leaves out a learner’s known cards only in the direction they were marked in (D-028)', async () => {
    const learner = await signIn();
    const guest = await counts('langSource=en&langTarget=he');
    const home = String(await topicId('home'));
    await markKnown(learner, [{ termId: await termId('fx-word-1'), langTarget: 'he' }]);
    const after = await counts('langSource=en&langTarget=he', learner.cookie);
    expect(after.all).toBe(guest.all - 1);
    expect(after.topics[home]).toBe(guest.topics[home]! - 1);
    expect((await counts('langSource=en&langTarget=en', learner.cookie)).all).toBe(7);
  });

  it('counts a learner’s saved cards, known ones included', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    await saveCards(learner, [
      { termId: one, langTarget: 'he' },
      { termId: await termId('fx-word-2'), langTarget: 'he' },
    ]);
    await markKnown(learner, [{ termId: one, langTarget: 'he' }]);
    expect((await counts('langSource=en&langTarget=he', learner.cookie)).saved).toBe(2);
    expect((await counts('langSource=en&langTarget=en', learner.cookie)).saved).toBe(0);
  });

  it('rejects invalid queries', async () => {
    expect((await api('/practices/counts?langSource=fr&langTarget=he')).status).toBe(400);
    expect((await api('/practices/counts?langSource=en')).status).toBe(400);
    expect((await api('/practices/counts?langSource=en&langTarget=he&topicId=1')).status).toBe(400);
  });
});

describe('POST /api/practices (guest)', () => {
  it('serves 5 ready cards with the direction once, and counts the practice', async () => {
    mockTurnstile(true);
    const res = await postJson('/practices', { ...guestBody, size: 50 });
    expect(res.status).toBe(200);
    const body = startPracticeResponseSchema.parse(await res.json());
    expect(body).toMatchObject({
      requested: 5,
      returned: 5,
      practiceToken: null,
      direction: { langSource: 'en', langTarget: 'he', sourceDir: 'ltr', targetDir: 'rtl' },
    });
    expect(new Set(body.cards.map((c) => c.termId)).size).toBe(5);
    for (const card of body.cards) {
      expect(card.back.kind).toBe('translation');
      expect(card).not.toHaveProperty('saved'); // guests have no saved cards
    }
    expect(await count('usage_counters')).toBe(1);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('builds gloss cards for the same language, numbered meanings included', async () => {
    mockTurnstile(true);
    await setSetting('guests.practiceSize', 10);
    const body = startPracticeResponseSchema.parse(
      await (await postJson('/practices', { ...guestBody, langTarget: 'en' })).json(),
    );
    expect(body.cards.every((c) => c.back.kind === 'gloss')).toBe(true);
    const multi = body.cards.find((c) => c.front.text === 'fx-word-2');
    expect(multi).toMatchObject({
      multipleMeanings: true,
      back: {
        meanings: [
          { translations: [], gloss: 'First meaning' },
          { translations: [], gloss: 'Second meaning' },
        ],
      },
    });
  });

  it('a translation card shows each meaning’s translations, the literal one and the extras', async () => {
    mockTurnstile(true);
    await setSetting('guests.practiceSize', 10);
    const body = startPracticeResponseSchema.parse(
      await (await postJson('/practices', guestBody)).json(),
    );
    const expr = body.cards.find((c) => c.front.text === 'fx-expr-1');
    expect(expr?.back).toMatchObject({ literal: ['מילולי-1'], literalSameAsTranslation: false });
    const two = body.cards.find((c) => c.front.text === 'fx-word-2');
    expect(two?.back.meanings.map((m) => m.translations)).toEqual([['מילה-2א'], ['מילה-2ב']]);
    expect(two?.extras).toEqual([
      { hints: [], synonyms: ['syn-a'] },
      { hints: [], synonyms: [] },
    ]);
    const one = body.cards.find((c) => c.front.text === 'fx-word-1');
    expect(one?.extras).toEqual([{ hints: ['Hint one.'], synonyms: [] }]);
  });

  it('refuses a missing or invalid Turnstile token and writes nothing', async () => {
    const res1 = await postJson('/practices', { ...guestBody, turnstileToken: undefined });
    expect(res1.status).toBe(403);
    expect(await errorCode(res1)).toBe('BOT_CHECK_FAILED');
    mockTurnstile(false);
    const res2 = await postJson('/practices', guestBody);
    expect(res2.status).toBe(403);
    expect(await count('usage_counters')).toBe(0);
    expect(await count('audit_log')).toBe(0);
  });

  it('enforces the daily cap; only the first block writes a marker and an audit entry', async () => {
    mockTurnstile(true);
    await setSetting('guests.practicesPerDay', 2);
    expect((await postJson('/practices', guestBody)).status).toBe(200);
    expect((await postJson('/practices', guestBody)).status).toBe(200);
    const blocked = await postJson('/practices', guestBody);
    expect(blocked.status).toBe(429);
    const { error } = errorResponseSchema.parse(await blocked.json());
    expect(error.code).toBe('RATE_LIMITED');
    // The limit and the next UTC midnight, for the app's message (D-191).
    expect(error.details).toEqual({
      limit: 2,
      resetsAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/),
    });
    const counters = await env.DB.prepare(`SELECT period FROM usage_counters`).all<{
      period: string;
    }>();
    expect(counters.results.every((r) => r.period.startsWith('d:'))).toBe(true);
    const rowsAfterFirstBlock = await count('usage_counters');
    expect((await postJson('/practices', guestBody)).status).toBe(429);
    expect(await count('usage_counters')).toBe(rowsAfterFirstBlock); // later blocks write nothing
    const audit = await env.DB.prepare(`SELECT action, entity_id FROM audit_log`).all<{
      action: string;
      entity_id: string;
    }>();
    expect(audit.results).toHaveLength(1);
    expect(audit.results[0]?.action).toBe('limit.exceeded');
    expect(audit.results[0]?.entity_id).toMatch(/^ip:[0-9a-f]{64}$/); // a hash, never the IP
  });

  it('is refused when guests are disabled or during maintenance', async () => {
    mockTurnstile(true);
    await setSetting('guests.enabled', false);
    expect((await postJson('/practices', guestBody)).status).toBe(401);
    await setSetting('guests.enabled', true);
    await setSetting('maintenance.enabled', true);
    await setSetting('maintenance.message', 'Back soon');
    const m = await postJson('/practices', guestBody);
    expect(m.status).toBe(403);
    expect(errorResponseSchema.parse(await m.json()).error.message).toBe('Back soon');
  });

  it('a guest asking for saved cards is told to sign in', async () => {
    mockTurnstile(true);
    const res = await postJson('/practices', { ...guestBody, selection: { kind: 'saved' } });
    expect(res.status).toBe(401);
    expect(await count('usage_counters')).toBe(0);
  });

  it('returns fewer cards when fewer are available', async () => {
    await env.DB.prepare(`UPDATE terms SET in_sample_set = 0 WHERE text <> 'fx-expr-1'`).run();
    await rebuildDerived();
    mockTurnstile(true);
    const body = startPracticeResponseSchema.parse(
      await (await postJson('/practices', guestBody)).json(),
    );
    expect(body).toMatchObject({ requested: 5, returned: 1 });
  });
});

describe('mutation guard (CSRF)', () => {
  it('refuses a missing or foreign Origin', async () => {
    mockTurnstile(true);
    expect(
      (await postJson('/practices', guestBody, { Origin: 'https://evil.example' })).status,
    ).toBe(403);
  });

  it('requires a JSON body', async () => {
    const res = await postJson('/practices', guestBody, { 'Content-Type': 'text/plain' });
    expect(res.status).toBe(400);
  });

  it('rejects unknown fields and the old field names', async () => {
    expect((await postJson('/practices', { ...guestBody, admin: true })).status).toBe(400);
    expect(
      (await postJson('/practices', { source: 'en', target: 'he', topicId: null })).status,
    ).toBe(400);
  });
});

describe('practice pool pick', () => {
  it('reads every candidate when there are up to 4× the amount, so the draws never come back short', async () => {
    // Draws that all land on the same key would find one term: with 7 candidates and 2 wanted
    // (between 2× and 4×), the pick must read them all instead.
    const pool = new D1PracticePool(createDb(env.DB), env.DB, () => 0.5);
    const selection = {
      langSource: 'en',
      langTarget: 'he',
      topicId: 0,
      sample: 0 as const,
      userId: null,
    };
    const available = await pool.available(selection);
    expect(available).toBe(7);
    const picked = await pool.pick(selection, 2, available);
    expect(new Set(picked).size).toBe(2);
  });
});

describe('POST /api/practices (learner)', () => {
  it('serves cards with their saved state and a practice token for exactly those cards', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    await saveCards(learner, [{ termId: one, langTarget: 'he' }]);
    const body = await start(learner.cookie, { ...guestBody, size: 10 });
    expect(body).toMatchObject({ requested: 10, returned: 7 });
    for (const card of body.cards) expect(card.saved).toBe(card.termId === one);
    const token = await verifyPracticeToken(
      env.PRACTICE_TOKEN_SECRET,
      body.practiceToken!,
      learner.userId,
      Date.now(),
    );
    for (const card of body.cards) expect(token?.has(card.termId, 'he')).toBe(true);
    expect(token?.has(one, 'en')).toBe(false); // another direction
    expect(token?.has(await termId('fx-draft'), 'he')).toBe(false);
  });

  it('a topic practice deals only that topic; known cards are skipped', async () => {
    const learner = await signIn();
    await markKnown(learner, [{ termId: await termId('fx-word-1'), langTarget: 'he' }]);
    const body = await start(learner.cookie, {
      ...guestBody,
      size: 10,
      selection: { kind: 'topic', topicId: await topicId('home') },
    });
    expect(body.cards.map((c) => c.front.text).sort()).toEqual(['fx-word-2', 'fx-word-6']);
  });

  it('a saved-cards practice deals the learner’s saved cards, known ones included', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    const three = await termId('fx-word-3');
    await saveCards(learner, [
      { termId: one, langTarget: 'he' },
      { termId: three, langTarget: 'he' },
      { termId: await termId('fx-word-5'), langTarget: 'en' }, // another direction
    ]);
    await markKnown(learner, [{ termId: one, langTarget: 'he' }]);
    const body = await start(learner.cookie, {
      ...guestBody,
      size: 10,
      selection: { kind: 'saved' },
    });
    expect(body.cards.map((c) => c.termId).sort()).toEqual([one, three].sort());
    expect(body.cards.every((c) => c.saved === true)).toBe(true);
  });

  it('a saved card in Trash is left out, and comes back when restored', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    await saveCards(learner, [{ termId: one, langTarget: 'he' }]);
    const c = createContainer(env.DB);
    const admin = await signIn('admin', 'boss@example.test');
    const actor = { userId: admin.userId, email: 'boss@example.test' };
    await c.admin.terms.trash(one, actor);
    const during = await start(learner.cookie, {
      ...guestBody,
      size: 10,
      selection: { kind: 'saved' },
    });
    expect(during.cards).toEqual([]);
    await c.admin.terms.restore(one, actor);
    const after = await start(learner.cookie, {
      ...guestBody,
      size: 10,
      selection: { kind: 'saved' },
    });
    expect(after.cards.map((x) => x.termId)).toEqual([one]);
  });

  it('refuses an inactive or unknown topic', async () => {
    const learner = await signIn();
    const res = await authed(learner.cookie, '/practices', {
      method: 'POST',
      json: { ...guestBody, size: 10, selection: { kind: 'topic', topicId: 999 } },
    });
    expect(res.status).toBe(400);
  });
});

describe('PracticeService (limits)', () => {
  const learner = { kind: 'learner' as const, userId: 'u1', isAdmin: false };

  async function service() {
    await env.DB.prepare(
      `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('u1', 'U', 'u1@example.test', 1, 0, 0)`,
    ).run();
    return createContainer(env.DB, loadConfig(env)).practices;
  }

  it('only accepts amounts from the settings', async () => {
    const practices = await service();
    await expect(practices.start({ ...guestBody, size: 7 }, learner)).rejects.toThrow(/Amount/);
    const ok = await practices.start({ ...guestBody, size: 10 }, learner);
    expect(ok).toMatchObject({ requested: 10, returned: 7 });
  });

  it('enforces the daily card cap with the remaining allowance; admins are exempt', async () => {
    const practices = await service();
    await setSetting('users.cardsPerDay', 15);
    await practices.start({ ...guestBody, size: 10 }, learner); // serves 7
    const err = await practices.start({ ...guestBody, size: 10 }, learner).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', details: { remaining: 8 } });
    await expect(
      practices.start({ ...guestBody, size: 10 }, { ...learner, isAdmin: true }),
    ).resolves.toBeTruthy();
  });

  it('saved-cards practices count toward the daily card cap too', async () => {
    const practices = await service();
    await setSetting('users.cardsPerDay', 10);
    await practices.start({ ...guestBody, size: 10, selection: { kind: 'saved' } }, learner);
    // Nothing saved: all 10 were given back, so a full practice still fits.
    await practices.start({ ...guestBody, size: 10 }, learner); // serves 7
    const err = await practices
      .start({ ...guestBody, size: 10, selection: { kind: 'saved' } }, learner)
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', details: { remaining: 3 } });
  });

  it('parallel starts cannot overshoot the daily cap: checked and counted in one step', async () => {
    const practices = await service();
    await setSetting('users.cardsPerDay', 20);
    const results = await Promise.allSettled(
      [1, 2, 3, 4].map(() => practices.start({ ...guestBody, size: 10 }, learner)),
    );
    // 7 cards are playable: each start reserves 10 and gives back the 3 it didn't serve.
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(2);
    const row = await env.DB.prepare(
      "SELECT count FROM usage_counters WHERE subject = 'user:' || ?",
    )
      .bind(learner.userId)
      .first<{ count: number }>();
    expect(row?.count ?? 0).toBeLessThanOrEqual(20);
  });

  it('random picking deals each card once, wrapping around the keys', async () => {
    const practices = await service();
    for (let i = 0; i < 10; i++) {
      const body = await practices.start({ ...guestBody, size: 10 }, { ...learner, isAdmin: true });
      expect(new Set(body.cards.map((c) => c.termId)).size).toBe(7);
    }
  });
});

describe('the sample set (D-038)', () => {
  const Q = 'langSource=en&langTarget=he';
  // fx-word-1 leaves the set: 6 of the 7 playable en → he cards stay in it.
  beforeEach(async () => {
    await env.DB.prepare(`UPDATE terms SET in_sample_set = 0 WHERE text = 'fx-word-1'`).run();
    await rebuildDerived();
  });

  it('counts both the full and the sample set', async () => {
    expect(await counts(Q)).toMatchObject({ all: 7, sample: 6 });
  });

  it('a guest only ever gets sample-set cards, whatever selection they send', async () => {
    await env.DB.prepare(`UPDATE terms SET in_sample_set = 0 WHERE text <> 'fx-word-2'`).run();
    await rebuildDerived();
    mockTurnstile(true);
    const res = await postJson('/practices', {
      ...guestBody,
      selection: { kind: 'topic', topicId: await topicId('nature') },
    });
    const body = startPracticeResponseSchema.parse(await res.json());
    expect(body.cards.map((c) => c.front.text)).toEqual(['fx-word-2']);
  });

  it('learners cannot ask for the sample set; admins can', async () => {
    const learner = await signIn('user', 'learner@example.test');
    const all = await start(learner.cookie, { ...guestBody, size: 10, sample: true });
    expect(all.returned).toBe(7);
    const admin = await signIn('admin', 'boss@example.test');
    const sample = await start(admin.cookie, { ...guestBody, size: 10, sample: true });
    expect(sample.returned).toBe(6);
  });
});
