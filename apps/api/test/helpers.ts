import { env } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { vi } from 'vitest';
import { signPracticeToken } from '../src/auth/practice-token';
import { createContainer } from '../src/container';

export const BASE = 'https://myvocab.test';
export const ORIGIN = 'http://localhost:5173'; // APP_URL in wrangler.jsonc vars

// Synthetic content only (PRD §14.2). Every card is in the sample set guests play (D-038).
// One row per term in one meaning; the translations are terms too (not cards unless marked).
export const FIXTURE_CSV = [
  'meaning,lang,text,card,sample,topics,explanation_en,explanation_he,literal_he,hints,other_synonyms',
  'm1,en,fx-word-1,true,true,home,Explanation one,,,Hint one.,',
  'm1,he,מילה-1,false,,,,,,,',
  'm2a,en,fx-word-2,true,true,home,First meaning,,,,syn-a',
  'm2a,he,מילה-2א,false,,,,,,,',
  'm2b,en,fx-word-2,,,,Second meaning,,,,',
  'm2b,he,מילה-2ב,false,,,,,,,',
  'm3,en,fx-word-3,true,true,nature,,,,,',
  'm3,he,מילה-3,false,,,,,,,',
  'm4,en,fx-word-4,true,true,,Explanation four only,,,,',
  'm5,en,fx-word-5,true,true,nature,Explanation five,,,,',
  'm5,he,מילה-5,false,,,,,,,',
  'm6,en,fx-word-6,true,true,home,Explanation six,,,,',
  'm6,he,מילה-6,false,,,,,,,',
  'm7,en,fx-word-7,true,true,,Explanation seven,,,,',
  'm7,he,מילה-7,false,,,,,,,',
  'm8,en,fx-draft,false,true,home,Draft explanation,,,,',
  'm8,he,מילה-טיוטה,false,,,,,,,',
  'm9,en,fx-expr-1,true,true,,Expression explanation,,מילולי-1,,',
  'm9,he,ביטוי-1,false,,,,,,,',
  'm10,he,מילה-א,true,true,home,,הסבר א,,,',
  'm10,en,fx-he-a,false,,,,,,,',
].join('\n');

export async function seedFixtures() {
  const report = await createContainer(env.DB).csvImport.run({
    csvText: FIXTURE_CSV,
    fileName: 'fixtures.csv',
    dryRun: false,
    createMissingTopics: true,
    actor: null,
    limits: null,
  });
  if (!report.committed) throw new Error(JSON.stringify(report.errors));
  // The import writes one audit row; tests that count audit rows start from zero.
  await env.DB.prepare('DELETE FROM audit_log').run();
}

export async function setSetting(key: string, value: unknown) {
  await env.DB.prepare(
    'INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  )
    .bind(key, JSON.stringify(value), Date.now())
    .run();
}

export async function count(table: string): Promise<number> {
  return (
    (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0
  );
}

export async function topicId(slug: string): Promise<number> {
  const row = await env.DB.prepare('SELECT id FROM topics WHERE slug = ?')
    .bind(slug)
    .first<{ id: number }>();
  if (!row) throw new Error(`No topic ${slug}`);
  return row.id;
}

/** Mocks Turnstile siteverify (the Worker's outbound fetch runs in this isolate). */
export function mockTurnstile(success: boolean, hostname = 'example.com') {
  const real = globalThis.fetch;
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://challenges.cloudflare.com/turnstile/')) {
      return Response.json({ success, hostname });
    }
    return real(input, init);
  });
}

export function api(path: string, init: RequestInit = {}) {
  return exports.default.fetch(`${BASE}/api${path}`, init);
}

export function postJson(path: string, body: unknown, headers: Record<string, string> = {}) {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

/** Signs in through the test-only endpoint; returns the session cookie (`name=value`). */
export async function signIn(
  role: 'user' | 'admin' = 'user',
  email?: string,
): Promise<{ cookie: string; userId: string }> {
  const res = await postJson('/test/session', { role, ...(email ? { email } : {}) });
  if (res.status !== 200) throw new Error(`test session failed: ${res.status}`);
  const setCookie = res.headers.get('Set-Cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const body = await res.json<{ user: { id: string } }>();
  return { cookie, userId: body.user.id };
}

/** A request with a session cookie (mutations get the Origin and JSON content type). */
export function authed(cookie: string, path: string, init: RequestInit & { json?: unknown } = {}) {
  const { json, ...rest } = init;
  const headers: Record<string, string> = { Cookie: cookie, ...(rest.headers as object) };
  if (rest.method && rest.method !== 'GET') headers.Origin = ORIGIN;
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  return api(path, {
    ...rest,
    headers,
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
}

/** A term's id by its text (fixture texts are unique across languages). */
export async function termId(text: string): Promise<string> {
  const row = await env.DB.prepare('SELECT id FROM terms WHERE text = ?')
    .bind(text)
    .first<{ id: string }>();
  if (!row) throw new Error(`No term ${text}`);
  return row.id;
}

/** A meaning id of a term (its first one, or the given position). */
export async function meaningOf(text: string, position = 1): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT tm.meaning_id AS id FROM term_meanings tm JOIN terms t ON t.id = tm.term_id
     WHERE t.text = ? AND tm.position_in_term = ?`,
  )
    .bind(text, position)
    .first<{ id: string }>();
  if (!row) throw new Error(`No meaning ${position} of ${text}`);
  return row.id;
}

/** A practice token for these cards, signed as the server would after serving them. */
export function tokenFor(userId: string, cards: { termId: string; langTarget: string }[]) {
  return signPracticeToken(env.PRACTICE_TOKEN_SECRET, userId, cards, Date.now());
}

/** Marks cards known through the progress endpoint, with a token covering them. */
export async function markKnown(
  learner: { cookie: string; userId: string },
  marks: { termId: string; langTarget: string; round?: number }[],
) {
  const res = await authed(learner.cookie, '/me/practice-progress', {
    method: 'POST',
    json: {
      practiceToken: await tokenFor(learner.userId, marks),
      known: marks.map((m) => ({
        termId: m.termId,
        langTarget: m.langTarget,
        round: m.round ?? 1,
      })),
      saved: [],
    },
  });
  if (res.status !== 200) throw new Error(`progress failed: ${res.status} ${await res.text()}`);
  return res.json<{
    known: number;
    saved: { termId: string; result: string }[];
    savedLimit: number;
  }>();
}

/** Saves (or unsaves) cards through the progress endpoint. */
export async function saveCards(
  learner: { cookie: string; userId: string },
  saves: { termId: string; langTarget: string; saved?: boolean }[],
) {
  const res = await authed(learner.cookie, '/me/practice-progress', {
    method: 'POST',
    json: {
      practiceToken: await tokenFor(learner.userId, saves),
      known: [],
      saved: saves.map((s) => ({
        termId: s.termId,
        langTarget: s.langTarget,
        saved: s.saved ?? true,
      })),
    },
  });
  if (res.status !== 200) throw new Error(`progress failed: ${res.status} ${await res.text()}`);
  return res.json<{
    known: number;
    saved: { termId: string; result: string }[];
    savedLimit: number;
  }>();
}

/** After a test changes content rows directly: rebuilds every derived row, as the admin would. */
export async function rebuildDerived() {
  await createContainer(env.DB).derived.rebuildAll();
}
