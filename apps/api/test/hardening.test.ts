import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  api,
  authed,
  BASE,
  markKnown,
  termId,
  mockTurnstile,
  ORIGIN,
  postJson,
  seedFixtures,
  setSetting,
  signIn,
} from './helpers';

/** Every table's full content, to prove a request wrote nothing (PRD §11.2 rules 5–6). */
async function snapshot(): Promise<string> {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  ).all<{ name: string }>();
  const out: Record<string, unknown> = {};
  for (const { name } of results) {
    out[name] = (await env.DB.prepare(`SELECT * FROM "${name}" ORDER BY 1, 2`).all()).results;
  }
  return JSON.stringify(out);
}

beforeEach(seedFixtures);

describe('security headers (PRD §14.4)', () => {
  it('every /api response is noindex, no-store and carries the security headers', async () => {
    for (const res of [await api('/health'), await api('/home'), await api('/nope')]) {
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=');
      expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    }
  });

  it('production errors are generic', async () => {
    const res = await api('/admin/terms/not-a-uuid', { headers: {} });
    expect(res.status).toBe(401);
    const body = await res.text();
    expect(body).not.toMatch(/SELECT|sqlite|stack|at .*\.ts/i);
  });
});

describe('burst limits (PRD §14.3)', () => {
  const refuse = { limit: async () => ({ success: false }) };

  async function fetchWith(overrides: Record<string, unknown>, path: string, init: RequestInit) {
    const ctx = createExecutionContext();
    const res = await createApp().fetch(
      new Request(`${BASE}/api${path}`, init),
      { ...env, ...overrides } as unknown as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }

  it('over the limit: 429 before anything else, and nothing is written', async () => {
    const before = await snapshot();
    const fetchSpy = mockTurnstile(true);
    const practice = await fetchWith({ RL_PRACTICES: refuse }, '/practices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({
        langSource: 'en',
        langTarget: 'he',
        selection: { kind: 'all' },
        turnstileToken: 't',
      }),
    });
    expect(practice.status).toBe(429);
    expect(fetchSpy).not.toHaveBeenCalled(); // not even the Turnstile call
    fetchSpy.mockRestore();
    for (const path of ['/practices/counts?langSource=en&langTarget=he', '/home']) {
      expect((await fetchWith({ RL_COUNTS: refuse }, path, {})).status, path).toBe(429);
    }
    const auth = await fetchWith({ RL_AUTH: refuse }, '/auth/sign-in/social', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ provider: 'google', callbackURL: '/' }),
    });
    expect(auth.status).toBe(429);
    expect(await snapshot()).toBe(before);
  });

  it("a learner's own data changes are limited per account (security review)", async () => {
    const learner = await signIn('user');
    const res = await fetchWith({ RL_ME: refuse }, '/me/practice-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: learner.cookie },
      body: JSON.stringify({ practiceToken: 'x', known: [], saved: [] }),
    });
    expect(res.status).toBe(429);
    // Reading stays unlimited by it.
    const list = await fetchWith({ RL_ME: refuse }, '/me/known', {
      headers: { Cookie: learner.cookie },
    });
    expect(list.status).toBe(200);
  });

  it('admin routes are limited per admin', async () => {
    const admin = await signIn('admin');
    const res = await fetchWith({ RL_ADMIN: refuse }, '/admin/stats', {
      headers: { Cookie: admin.cookie },
    });
    expect(res.status).toBe(429);
  });
});

describe('write discipline (PRD §11.2)', () => {
  it('read-only requests of guests, learners and admins write nothing', async () => {
    const learner = await signIn('user');
    const admin = await signIn('admin');
    const id = await termId('fx-word-1');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    const before = await snapshot();
    const reads = [
      api('/home'),
      api('/practices/counts?langSource=en&langTarget=he'),
      api('/me'),
      authed(learner.cookie, '/me'),
      authed(learner.cookie, '/home'),
      authed(learner.cookie, '/practices/counts?langSource=en&langTarget=en'),
      authed(learner.cookie, '/me/known?sort=az'),
      authed(learner.cookie, '/me/saved'),
      ...[
        '/admin/stats',
        '/admin/terms',
        `/admin/terms/${id}`,
        '/admin/terms/lookup?lang=en&text=fx-word-1',
        '/admin/trash',
        '/admin/topics',
        '/admin/languages',
        '/admin/users',
        '/admin/settings',
        '/admin/audit',
        '/admin/import/template',
      ].map((p) => authed(admin.cookie, p)),
    ];
    for (const res of await Promise.all(reads)) expect(res.status).toBe(200);
    expect(await snapshot()).toBe(before);
  });

  it('refused requests write nothing (CSRF, auth, validation, bot check)', async () => {
    const learner = await signIn('user');
    const before = await snapshot();
    const fetchSpy = mockTurnstile(false);
    const refused = [
      await api('/practices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      await postJson('/practices', {
        langSource: 'en',
        langTarget: 'he',
        selection: { kind: 'all' },
        turnstileToken: 'x',
      }),
      await postJson('/me/practice-progress', { practiceToken: 'x', known: [], saved: [] }),
      await authed(learner.cookie, '/admin/terms', {
        method: 'POST',
        json: { lang: 'en', text: 'x' },
      }),
      await authed(learner.cookie, '/me/practice-progress', {
        method: 'POST',
        json: { known: [] },
      }),
      // A forged token writes nothing either.
      await authed(learner.cookie, '/me/practice-progress', {
        method: 'POST',
        json: {
          practiceToken: 'forged.token',
          known: [{ termId: await termId('fx-word-2'), langTarget: 'he', round: 1 }],
          saved: [{ termId: await termId('fx-word-2'), langTarget: 'he', saved: true }],
        },
      }),
    ];
    fetchSpy.mockRestore();
    expect(refused.map((r) => r.status)).toEqual([403, 403, 401, 403, 400, 200]);
    expect(await snapshot()).toBe(before);
  });

  it('a learner practice start writes two usage counter rows: the learner’s and the shared daily total', async () => {
    const learner = await signIn('user');
    const count = async () =>
      (await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_counters').first<{ n: number }>())!.n;
    expect(await count()).toBe(0);
    const res = await authed(learner.cookie, '/practices', {
      method: 'POST',
      json: { langSource: 'en', langTarget: 'he', selection: { kind: 'all' }, size: 10 },
    });
    expect(res.status).toBe(200);
    // The learner's daily cards, and practices:learners for the Learners page (FR-A86).
    expect(await count()).toBe(2);
  });
});

describe('the public cache (security safeguard 3)', () => {
  /** The app with the cache on, as in production. */
  async function cachedFetch(path: string, init: RequestInit = {}) {
    const ctx = createExecutionContext();
    const res = await createApp().fetch(
      new Request(`${BASE}/api${path}`, init),
      { ...env, PUBLIC_CACHE_SECONDS: '60' } as unknown as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return res;
  }
  type Home = {
    user: { id: string } | null;
    maintenance: { message: string };
    counts: { all: number; saved: number | null };
  };

  it('shares only same-for-everyone data; each learner gets their own user and counts', async () => {
    const first = await (await cachedFetch('/home')).json<Home>();
    await setSetting('maintenance.message', 'Changed');
    const again = await cachedFetch('/home');
    expect(again.headers.get('Cache-Control')).toBe('no-store'); // browsers never keep it
    expect((await again.json<Home>()).maintenance.message).toBe(first.maintenance.message);

    const learner = await signIn();
    await markKnown(learner, [{ termId: await termId('fx-word-1'), langTarget: 'he' }]);
    const mine = await (
      await cachedFetch('/home', { headers: { Cookie: learner.cookie } })
    ).json<Home>();
    expect(mine.user?.id).toBe(learner.userId);
    expect(mine.counts).toMatchObject({ all: first.counts.all - 1, saved: 0 });

    // A guest right after never sees the learner's data.
    const guest = await (await cachedFetch('/home')).json<Home>();
    expect(guest.user).toBeNull();
    expect(guest.counts).toMatchObject({ all: first.counts.all, saved: null });
  });
});
