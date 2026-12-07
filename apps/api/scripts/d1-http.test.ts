import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { D1Http } from './lib/d1-http';
import { readTable } from './lib/export-data';

/** A stand-in for Cloudflare's D1 /query API, answering from an in-memory SQLite database. */
function fakeApi(db: DatabaseSync, sent: { url: string; auth: string; body: unknown }[] = []) {
  return (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { sql: string; params: unknown[] };
    sent.push({ url, auth: (init.headers as Record<string, string>).Authorization!, body });
    try {
      const results = db.prepare(body.sql).all(...(body.params as never[]));
      return Response.json({ success: true, errors: [], result: [{ results, success: true }] });
    } catch (e) {
      return Response.json(
        { success: false, errors: [{ code: 7500, message: (e as Error).message }], result: [] },
        { status: 400 },
      );
    }
  }) as unknown as typeof fetch;
}

describe('D1 over the REST API (backups in GitHub Actions, PRD §7.12)', () => {
  const db = new DatabaseSync(':memory:');
  db.prepare('CREATE TABLE topics (id INTEGER PRIMARY KEY, slug TEXT, name TEXT)').run();
  db.prepare('INSERT INTO topics VALUES (?, ?, ?), (?, ?, ?)').run(
    1,
    'home',
    'Home',
    2,
    'nature',
    'Nature',
  );

  it('runs a statement with its parameters against the database and account given', async () => {
    const sent: { url: string; auth: string; body: unknown }[] = [];
    const d1 = new D1Http('acc-1', 'db-1', 'secret-token', fakeApi(db, sent));
    const { results } = await d1.prepare('SELECT slug FROM topics WHERE id > ?').bind(1).all();
    expect(results).toEqual([{ slug: 'nature' }]);
    expect(await d1.prepare('SELECT COUNT(*) AS n FROM topics').first()).toEqual({ n: 2 });
    expect(sent[0]).toEqual({
      url: 'https://api.cloudflare.com/client/v4/accounts/acc-1/d1/database/db-1/query',
      auth: 'Bearer secret-token',
      body: { sql: 'SELECT slug FROM topics WHERE id > ?', params: [1] },
    });
  });

  it('serves the export’s own reads (paged table rows)', async () => {
    const d1 = new D1Http('acc', 'db', 'token', fakeApi(db)).asD1();
    const rows = await readTable(d1, 'topics');
    expect(rows.map((r) => r.slug)).toEqual(['home', 'nature']);
  });

  it('an error names neither the token nor the account; busy answers are retried', async () => {
    const d1 = new D1Http('acc-xyz', 'db', 'secret-token', fakeApi(db));
    const err = await d1
      .prepare('SELECT * FROM missing_acc-xyz')
      .all()
      .catch((e: Error) => e);
    expect(String(err)).toContain('D1 API:');
    expect(String(err)).not.toContain('secret-token');
    expect(String(err)).not.toContain('acc-xyz');
    let calls = 0;
    const busy = (async () => {
      calls += 1;
      return calls === 1
        ? new Response('busy', { status: 429 })
        : Response.json({ success: true, result: [{ results: [{ ok: 1 }] }] });
    }) as unknown as typeof fetch;
    expect(await new D1Http('a', 'd', 't', busy).prepare('SELECT 1 AS ok').first()).toEqual({
      ok: 1,
    });
    expect(calls).toBe(2);
  });
});
