import { env } from 'cloudflare:test';
import type { AdminTerm, MeaningGroup, MeaningGroupSave } from '@myvocab/contracts';
import { finalMeaningOrder as finalOrder } from '@myvocab/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, authed, markKnown, meaningOf, seedFixtures, signIn, termId } from './helpers';

/** The Resolve page (D-288): GET / PUT /api/admin/meanings/around/:termId. */

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const around = async (id: string) =>
  (await req(`/admin/meanings/around/${id}`)).json<MeaningGroup>();
const put = (id: string, json: unknown) =>
  req(`/admin/meanings/around/${id}`, { method: 'PUT', json });
/** The body of a save that changes nothing. */
const bodyOf = (g: MeaningGroup) => ({
  meanings: g.meanings.map((m) => ({
    meaningId: m.meaningId,
    version: m.version,
    glosses: { ...m.glosses },
    terms: m.terms.map((t) => ({ ...t })),
  })) as MeaningGroupSave['meanings'],
  termVersions: Object.fromEntries(g.terms.map((t) => [t.termId, t.version])),
});
const audits = async () =>
  (
    await env.DB.prepare('SELECT action, details FROM audit_log ORDER BY id').all<{
      action: string;
      details: string;
    }>()
  ).results.map((r) => ({ action: r.action, details: JSON.parse(r.details) }));
const content = async () => {
  const out: Record<string, unknown> = {};
  for (const table of ['terms', 'meanings', 'meaning_glosses', 'term_meanings']) {
    out[table] = (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()).results;
  }
  return JSON.stringify(out);
};
const getTerm = async (id: string) => (await req(`/admin/terms/${id}`)).json<AdminTerm>();
const cardOf = async (id: string, target: string) =>
  (
    await env.DB.prepare('SELECT card FROM term_cards WHERE term_id = ? AND lang_target = ?')
      .bind(id, target)
      .first<{ card: string }>()
  )?.card ?? null;
const setLists = (term: string, meaning: string, hints: string[], other: string[] = []) =>
  env.DB.prepare(
    'UPDATE term_meanings SET hints = ?, other_synonyms = ? WHERE term_id = ? AND meaning_id = ?',
  )
    .bind(JSON.stringify(hints), JSON.stringify(other), term, meaning)
    .run();
/** A meaning in a body, by id. */
const inBody = (body: ReturnType<typeof bodyOf>, meaningId: string) =>
  body.meanings.find((m) => m.meaningId === meaningId)!;

describe('GET /api/admin/meanings/around/:termId', () => {
  it('admins only', async () => {
    const id = await termId('fx-word-2');
    expect((await api(`/admin/meanings/around/${id}`)).status).toBe(401);
    const learner = await signIn('user');
    expect((await authed(learner.cookie, `/admin/meanings/around/${id}`)).status).toBe(403);
  });

  it("the term's meanings, then those of the terms on them, with every term's data", async () => {
    const id = await termId('fx-word-2');
    const [m2a, m2b, m1] = [
      await meaningOf('fx-word-2'),
      await meaningOf('fx-word-2', 2),
      await meaningOf('fx-word-1'),
    ];
    const he = await termId('מילה-2א');
    // מילה-2א is on fx-word-1's meaning too: one step out, so it is in the group.
    await env.DB.prepare(
      `INSERT INTO term_meanings (term_id, meaning_id, position_in_term, position_in_meaning)
       VALUES (?, ?, 2, 2)`,
    )
      .bind(he, m1)
      .run();
    const g = await around(id);
    expect(g.start).toEqual({ termId: id, lang: 'en', text: 'fx-word-2' });
    expect(g.meanings.map((m) => m.meaningId)).toEqual([m2a, m2b, m1]);
    expect(g.total).toBe(3);
    expect(g.meanings[0]).toMatchObject({
      glosses: { en: 'First meaning' },
      terms: [
        { termId: id, hints: [], otherSynonyms: ['syn-a'] },
        { termId: he, hints: [], otherSynonyms: [] },
      ],
    });
    const fx1 = g.terms.find((t) => t.text === 'fx-word-1')!;
    expect(fx1).toMatchObject({ lang: 'en', isCard: true, version: expect.any(Number) });
    expect(fx1.data.meanings).toHaveLength(1);
    expect(g.terms.find((t) => t.termId === he)!.data.meanings).toHaveLength(2);
  });

  it('404 for a term that is not there', async () => {
    const res = await req('/admin/meanings/around/00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });
});

describe('PUT /api/admin/meanings/around/:termId', () => {
  it('changing nothing writes nothing', async () => {
    const id = await termId('fx-word-2');
    const before = await content();
    const res = await put(id, bodyOf(await around(id)));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await content()).toBe(before);
    expect(await audits()).toEqual([]);
  });

  it('moves a term to another meaning with its lists, in the place of the one it left', async () => {
    const id = await termId('fx-word-2');
    const he = await termId('מילה-2א');
    const [m2a, m2b] = [await meaningOf('fx-word-2'), await meaningOf('fx-word-2', 2)];
    await setLists(he, m2a, ['רמז.'], ['קרובה']);
    const g = await around(id);
    const body = bodyOf(g);
    const a = inBody(body, m2a);
    const moving = a.terms.find((t) => t.termId === he)!;
    a.terms = a.terms.filter((t) => t.termId !== he);
    inBody(body, m2b).terms.push(moving);
    const res = await put(id, body);
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await res.json<MeaningGroup>();
    expect(after.meanings.find((m) => m.meaningId === m2b)!.terms).toEqual(
      expect.arrayContaining([{ termId: he, hints: ['רמז.'], otherSynonyms: ['קרובה'] }]),
    );
    expect(after.meanings.find((m) => m.meaningId === m2a)!.terms.map((t) => t.termId)).toEqual([
      id,
    ]);
    // Its only meaning now is m2b, at the place m2a had.
    expect(await meaningOf('מילה-2א')).toBe(m2b);
    // The card of fx-word-2 into Hebrew is rebuilt: both Hebrew terms on its second meaning, the
    // moved one last.
    const card = JSON.parse((await cardOf(id, 'he'))!) as {
      back: { meanings: { translations: string[] }[] };
    };
    expect(card.back.meanings.map((m) => m.translations)).toEqual([['מילה-2ב', 'מילה-2א']]);
    const [entry] = await audits();
    expect(entry).toMatchObject({
      action: 'meaning.resolve',
      details: {
        before: expect.arrayContaining([
          expect.objectContaining({
            meaningId: m2a,
            terms: expect.arrayContaining([
              { termId: he, text: 'מילה-2א', hints: ['רמז.'], otherSynonyms: ['קרובה'] },
            ]),
          }),
        ]),
      },
    });
    expect(entry!.details.after.map((m: { meaningId: string }) => m.meaningId).sort()).toEqual(
      [m2a, m2b].sort(),
    );
  });

  it('merges two meanings: one left with no terms is deleted with its glosses', async () => {
    const id = await termId('fx-word-2');
    const [m2a, m2b] = [await meaningOf('fx-word-2'), await meaningOf('fx-word-2', 2)];
    const body = bodyOf(await around(id));
    const a = inBody(body, m2a);
    const b = inBody(body, m2b);
    a.terms.push(...b.terms.filter((t) => t.termId !== id));
    b.terms = [];
    b.glosses = {};
    const res = await put(id, body);
    expect(res.status, await res.clone().text()).toBe(200);
    expect((await res.json<MeaningGroup>()).meanings.map((m) => m.meaningId)).toEqual([m2a]);
    expect(
      await env.DB.prepare('SELECT 1 FROM meanings WHERE id = ?').bind(m2b).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('SELECT 1 FROM meaning_glosses WHERE meaning_id = ?').bind(m2b).first(),
    ).toBeNull();
    expect((await getTerm(id)).meanings).toHaveLength(1);
    expect((await audits())[0]!.details.deleted).toEqual([m2b]);
  });

  it('a new meaning, and a hint moved between two meanings of one term', async () => {
    const id = await termId('fx-word-2');
    const he = await termId('מילה-2ב');
    const [m2a, m2b] = [await meaningOf('fx-word-2'), await meaningOf('fx-word-2', 2)];
    await setLists(id, m2a, ['Moves to the second.']);
    const body = bodyOf(await around(id));
    const a = inBody(body, m2a);
    const b = inBody(body, m2b);
    a.terms.find((t) => t.termId === id)!.hints = [];
    b.terms.find((t) => t.termId === id)!.hints = ['Moves to the second.'];
    b.terms = b.terms.filter((t) => t.termId !== he);
    body.meanings.push({
      new: 'n1',
      glosses: { he: 'פירוש חדש' },
      terms: [{ termId: he, hints: [], otherSynonyms: [] }],
    });
    const res = await put(id, body);
    expect(res.status, await res.clone().text()).toBe(200);
    const term = await getTerm(id);
    expect(term.meanings.map((m) => m.hints)).toEqual([[], ['Moves to the second.']]);
    const moved = await getTerm(he);
    expect(moved.meanings).toHaveLength(1);
    expect(moved.meanings[0]).toMatchObject({ glosses: { he: 'פירוש חדש' }, terms: [] });
    expect(moved.meanings[0]!.meaningId).not.toBe(m2b);
    expect((await audits())[0]!.details.created).toEqual([moved.meanings[0]!.meaningId]);
  });

  it('a term or meaning changed since it was read gets 409, and nothing is written', async () => {
    const id = await termId('fx-word-2');
    const g = await around(id);
    const body = bodyOf(g);
    body.meanings[0]!.glosses = { en: 'Never saved' };
    await env.DB.prepare('UPDATE terms SET version = version + 1 WHERE text = ?')
      .bind('מילה-2ב')
      .run();
    const before = await content();
    expect((await put(id, body)).status).toBe(409);
    expect(await content()).toBe(before);

    const fresh = bodyOf(await around(id));
    fresh.meanings[0]!.version = fresh.meanings[0]!.version! + 1;
    expect((await put(id, fresh)).status).toBe(409);

    // A meaning that isn't in the group, or one left out.
    const other = bodyOf(await around(id));
    other.meanings[1]!.meaningId = await meaningOf('fx-word-1');
    expect((await put(id, other)).status).toBe(409);
    const missing = bodyOf(await around(id));
    missing.meanings.pop();
    expect((await put(id, missing)).status).toBe(409);
    expect(await content()).toBe(before);
  });

  it('refuses what breaks a rule, says where, and writes nothing', async () => {
    const id = await termId('fx-word-2');
    const body = bodyOf(await around(id));
    body.meanings[0]!.terms[0]!.hints = ['A **broken hint'];
    body.meanings[1]!.terms.push({ ...body.meanings[1]!.terms[0]! });
    const before = await content();
    const res = await put(id, body);
    expect(res.status).toBe(400);
    const error = await res.json<{ error: { details: { path: string }[] } }>();
    expect(error.error.details.map((d) => d.path)).toEqual([
      'meanings[0].terms[0].hints[0]',
      expect.stringMatching(/^meanings\[1\]\.terms\[\d\]$/),
    ]);
    expect(await content()).toBe(before);
  });

  it('a meaning with nothing in another language is allowed, as in the editor (a warning)', async () => {
    const id = await termId('fx-word-4');
    const body = bodyOf(await around(id));
    body.meanings[0]!.glosses = {};
    expect((await put(id, body)).status).toBe(200);
  });

  it('known words stay known', async () => {
    const id = await termId('fx-word-2');
    const learner = await signIn('user');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    const [m2a, m2b] = [await meaningOf('fx-word-2'), await meaningOf('fx-word-2', 2)];
    const body = bodyOf(await around(id));
    const b = inBody(body, m2b);
    inBody(body, m2a).terms.push(...b.terms.filter((t) => t.termId !== id));
    b.terms = [];
    expect((await put(id, body)).status).toBe(200);
    const known = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM user_known_terms WHERE term_id = ?',
    )
      .bind(id)
      .first<{ n: number }>();
    expect(known?.n).toBe(1);
  });
});

describe('finalMeaningOrder', () => {
  const group = new Set(['a', 'b', 'c']);
  it('a moved term takes the place of the meaning it left; others go last', () => {
    expect(finalOrder(['x', 'a', 'y'], group, ['b'], (m) => m !== 'a')).toEqual(['x', 'b', 'y']);
    expect(finalOrder(['a', 'x'], group, ['a', 'b', 'c'], () => true)).toEqual([
      'a',
      'x',
      'b',
      'c',
    ]);
    expect(finalOrder(['a', 'x'], group, [], () => false)).toEqual(['x']);
  });
});
