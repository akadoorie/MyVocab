import { env } from 'cloudflare:test';
import {
  knownListResponseSchema,
  practiceProgressResponseSchema,
  savedListResponseSchema,
  startPracticeResponseSchema,
  type KnownListResponse,
} from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import {
  api,
  authed,
  count,
  markKnown,
  postJson,
  saveCards,
  seedFixtures,
  setSetting,
  signIn,
  termId,
  tokenFor,
  topicId,
} from './helpers';

beforeEach(seedFixtures);

type Learner = { cookie: string; userId: string };

const progress = async (learner: Learner, body: Record<string, unknown>) =>
  authed(learner.cookie, '/me/practice-progress', { method: 'POST', json: body });
const listKnown = async (cookie: string, q = '') => {
  const res = await authed(cookie, `/me/known${q}`);
  expect(res.status).toBe(200);
  return knownListResponseSchema.parse(await res.json());
};
const listSaved = async (cookie: string, q = '') => {
  const res = await authed(cookie, `/me/saved${q}`);
  expect(res.status).toBe(200);
  return savedListResponseSchema.parse(await res.json());
};
const knownRows = async () =>
  (
    await env.DB.prepare(
      `SELECT t.text, k.lang_target, k.known_in_round FROM user_known_terms k
       JOIN terms t ON t.id = k.term_id ORDER BY t.text, k.lang_target`,
    ).all<{ text: string; lang_target: string; known_in_round: number }>()
  ).results;
const admin = async () => {
  const a = await signIn('admin', 'boss@example.test');
  return {
    actor: { userId: a.userId, email: 'boss@example.test' },
    terms: createContainer(env.DB).admin.terms,
  };
};

describe('learner endpoints: guests', () => {
  it('answers 401 to guests on every endpoint', async () => {
    const id = await termId('fx-word-1');
    expect((await api('/me/known')).status).toBe(401);
    expect((await api('/me/saved')).status).toBe(401);
    expect(
      (await postJson('/me/practice-progress', { practiceToken: 'x', known: [], saved: [] }))
        .status,
    ).toBe(401);
    expect(
      (await postJson('/me/known/restore', { marks: [{ termId: id, langTarget: 'he' }] })).status,
    ).toBe(401);
    expect(
      (
        await api(`/me/known/${id}?langTarget=he`, {
          method: 'DELETE',
          headers: { Origin: 'http://localhost:5173' },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await api(`/me/saved/${id}?langTarget=he`, {
          method: 'DELETE',
          headers: { Origin: 'http://localhost:5173' },
        })
      ).status,
    ).toBe(401);
  });
});

describe('POST /api/me/practice-progress (D-137)', () => {
  it('writes the known marks and saves of a real practice in one request', async () => {
    const learner = await signIn();
    const res = await authed(learner.cookie, '/practices', {
      method: 'POST',
      json: { langSource: 'en', langTarget: 'he', selection: { kind: 'all' }, size: 10 },
    });
    const practice = startPracticeResponseSchema.parse(await res.json());
    const [a, b, c] = practice.cards;
    const sent = await progress(learner, {
      practiceToken: practice.practiceToken,
      known: [
        { termId: a!.termId, langTarget: 'he', round: 1 },
        { termId: b!.termId, langTarget: 'he', round: 2 },
      ],
      saved: [{ termId: c!.termId, langTarget: 'he', saved: true }],
    });
    expect(sent.status).toBe(200);
    const body = practiceProgressResponseSchema.parse(await sent.json());
    expect(body).toEqual({
      known: 2,
      unknown: 0,
      saved: [{ termId: c!.termId, langTarget: 'he', result: 'saved' }],
      savedLimit: 300,
    });
    expect(await count('user_known_terms')).toBe(2);
    expect(await count('user_saved_cards')).toBe(1);

    // The app was hidden, then the learner took a Know back (FR-L53): a later request of the same
    // practice removes it. A mark the token doesn't list (another direction here) is never touched.
    const outside = await termId('fx-word-1');
    await markKnown(learner, [{ termId: outside, langTarget: 'en' }]);
    const again = await progress(learner, {
      practiceToken: practice.practiceToken,
      known: [],
      saved: [],
      unknown: [
        { termId: b!.termId, langTarget: 'he' },
        { termId: outside, langTarget: 'en' },
      ],
    });
    expect(practiceProgressResponseSchema.parse(await again.json()).unknown).toBe(1);
    expect(await count('user_known_terms')).toBe(2); // a + the outside mark
  });

  it('is idempotent and keeps the first mark of a card (D-028)', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    expect((await markKnown(learner, [{ termId: id, langTarget: 'he', round: 1 }])).known).toBe(1);
    expect((await markKnown(learner, [{ termId: id, langTarget: 'he', round: 3 }])).known).toBe(0);
    expect(await knownRows()).toEqual([
      { text: 'fx-word-1', lang_target: 'he', known_in_round: 1 },
    ]);
    // Another direction is another mark.
    await markKnown(learner, [{ termId: id, langTarget: 'en' }]);
    expect(await count('user_known_terms')).toBe(2);
  });

  it('ignores cards the token doesn’t list, and a token of another learner, tampered or expired', async () => {
    const learner = await signIn();
    const other = await signIn('user', 'other@example.test');
    const one = await termId('fx-word-1');
    const two = await termId('fx-word-2');
    const token = await tokenFor(learner.userId, [{ termId: one, langTarget: 'he' }]);
    const send = (who: Learner, practiceToken: string) =>
      progress(who, {
        practiceToken,
        known: [
          { termId: one, langTarget: 'he', round: 1 },
          { termId: two, langTarget: 'he', round: 1 }, // not served
          { termId: one, langTarget: 'en', round: 1 }, // another direction
        ],
        saved: [{ termId: two, langTarget: 'he', saved: true }],
      }).then((r) => r.json<{ known: number; saved: { result: string }[] }>());

    expect(await send(other, token)).toMatchObject({ known: 0, saved: [{ result: 'ignored' }] });
    const tampered = `${token.slice(0, -2)}${token.endsWith('A') ? 'B' : 'A'}A`;
    expect((await send(learner, tampered)).known).toBe(0);
    const expired = await (
      await import('../src/auth/practice-token')
    ).signPracticeToken(
      env.PRACTICE_TOKEN_SECRET,
      learner.userId,
      [{ termId: one, langTarget: 'he' }],
      Date.now() - 31 * 86_400_000,
    );
    expect((await send(learner, expired)).known).toBe(0);
    expect(await count('user_known_terms')).toBe(0);

    expect(await send(learner, token)).toMatchObject({ known: 1, saved: [{ result: 'ignored' }] });
    expect(await knownRows()).toEqual([
      { text: 'fx-word-1', lang_target: 'he', known_in_round: 1 },
    ]);
  });

  it('skips terms that went to Trash after the practice started', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    const { actor, terms } = await admin();
    await terms.trash(id, actor);
    expect((await markKnown(learner, [{ termId: id, langTarget: 'he' }])).known).toBe(0);
    expect((await saveCards(learner, [{ termId: id, langTarget: 'he' }])).saved).toEqual([
      { termId: id, langTarget: 'he', result: 'saved' },
    ]);
    expect(await count('user_saved_cards')).toBe(0);
  });

  it('validates the body strictly', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    const token = await tokenFor(learner.userId, [{ termId: id, langTarget: 'he' }]);
    for (const body of [
      { practiceToken: token, known: [{ itemId: id, target: 'he', round: 1 }], saved: [] },
      {
        practiceToken: token,
        known: [{ termId: 'not-a-uuid', langTarget: 'he', round: 1 }],
        saved: [],
      },
      { practiceToken: token, known: [{ termId: id, langTarget: 'he', round: 0 }], saved: [] },
      { practiceToken: token, known: [], saved: [], extra: 1 },
      { known: [], saved: [] },
    ]) {
      expect((await progress(learner, body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('saved cards (FR-L80–86)', () => {
  it('the last entry for a card decides; unsaving removes it', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    const res = await saveCards(learner, [
      { termId: id, langTarget: 'he', saved: true },
      { termId: id, langTarget: 'he', saved: false },
      { termId: id, langTarget: 'he', saved: true },
    ]);
    expect(res.saved).toEqual([{ termId: id, langTarget: 'he', result: 'saved' }]);
    expect(await count('user_saved_cards')).toBe(1);
    const off = await saveCards(learner, [{ termId: id, langTarget: 'he', saved: false }]);
    expect(off.saved).toEqual([{ termId: id, langTarget: 'he', result: 'removed' }]);
    expect(await count('user_saved_cards')).toBe(0);
  });

  it('enforces the default limit and a learner’s own limit', async () => {
    const learner = await signIn();
    await setSetting('saved.limitDefault', 2);
    const ids = await Promise.all(['fx-word-1', 'fx-word-2', 'fx-word-3'].map((t) => termId(t)));
    const res = await saveCards(
      learner,
      ids.map((id) => ({ termId: id, langTarget: 'he' })),
    );
    expect(res.savedLimit).toBe(2);
    expect(res.saved.map((s) => s.result)).toEqual(['saved', 'saved', 'limit']);
    // Removing one in the same request makes room.
    const swap = await saveCards(learner, [
      { termId: ids[0]!, langTarget: 'he', saved: false },
      { termId: ids[2]!, langTarget: 'he', saved: true },
    ]);
    expect(swap.saved.map((s) => s.result)).toEqual(['removed', 'saved']);
    // My saved cards shows the limit as it is set now, whatever the filter (D-247).
    expect((await listSaved(learner.cookie)).limit).toBe(2);
    await setSetting('saved.limitDefault', 7);
    expect((await listSaved(learner.cookie, '?q=fx-word-3')).limit).toBe(7);

    await env.DB.prepare('UPDATE user SET saved_cards_limit = 5 WHERE id = ?')
      .bind(learner.userId)
      .run();
    expect(
      (await saveCards(learner, [{ termId: ids[0]!, langTarget: 'he' }])).saved[0]?.result,
    ).toBe('saved');
    expect((await listSaved(learner.cookie)).limit).toBe(5);
  });

  it('while saving is paused, adding is refused and removing still works', async () => {
    const learner = await signIn();
    const one = await termId('fx-word-1');
    const two = await termId('fx-word-2');
    await saveCards(learner, [{ termId: one, langTarget: 'he' }]);
    await setSetting('saved.enabled', false);
    const res = await saveCards(learner, [
      { termId: two, langTarget: 'he', saved: true },
      { termId: one, langTarget: 'he', saved: false },
    ]);
    expect(res.saved.map((s) => s.result)).toEqual(['paused', 'removed']);
    await saveCards(learner, [{ termId: one, langTarget: 'he' }]).catch(() => null);
    await setSetting('saved.enabled', true);
    await saveCards(learner, [{ termId: one, langTarget: 'he' }]);
    await setSetting('saved.enabled', false);
    const del = await authed(learner.cookie, `/me/saved/${one}?langTarget=he`, {
      method: 'DELETE',
    });
    expect(await del.json()).toEqual({ saved: false });
    expect(await count('user_saved_cards')).toBe(0);
  });

  it('counts save and unsave changes per day (security safeguard 2)', async () => {
    const learner = await signIn();
    await setSetting('saved.dailyChangesMax', 3);
    const one = await termId('fx-word-1');
    const two = await termId('fx-word-2');
    await saveCards(learner, [
      { termId: one, langTarget: 'he' },
      { termId: two, langTarget: 'he' },
    ]);
    const capped = await saveCards(learner, [
      { termId: one, langTarget: 'he', saved: false },
      { termId: two, langTarget: 'he', saved: false },
    ]);
    expect(capped.saved.map((s) => s.result)).toEqual(['daily_cap', 'daily_cap']);
    expect(await count('user_saved_cards')).toBe(2);
    // Cards already in the wanted state cost nothing.
    const same = await saveCards(learner, [{ termId: one, langTarget: 'he' }]);
    expect(same.saved[0]?.result).toBe('saved');
  });

  it('lists saved cards with their ready card, filters and sorts', async () => {
    const learner = await signIn();
    const ids = await Promise.all(['fx-word-2', 'fx-word-1', 'מילה-א'].map((t) => termId(t)));
    await saveCards(learner, [{ termId: ids[0]!, langTarget: 'he' }]);
    await saveCards(learner, [{ termId: ids[1]!, langTarget: 'en' }]);
    await saveCards(learner, [{ termId: ids[2]!, langTarget: 'en' }]);
    const all = await listSaved(learner.cookie);
    expect(all.total).toBe(3);
    expect(all.cards.map((c) => c.text)).toEqual(['מילה-א', 'fx-word-1', 'fx-word-2']); // newest first
    expect((await listSaved(learner.cookie, '?sort=oldest')).cards.map((c) => c.text)).toEqual([
      'fx-word-2',
      'fx-word-1',
      'מילה-א',
    ]);
    const two = all.cards.find((c) => c.text === 'fx-word-2');
    expect(two).toMatchObject({
      langTarget: 'he',
      dir: 'ltr',
      targetDir: 'rtl',
      topics: [{ name: 'Home' }],
    });
    expect(two?.card?.back.meanings.map((m) => m.translations)).toEqual([['מילה-2א'], ['מילה-2ב']]);
    expect(
      (await listSaved(learner.cookie, '?lang=en&langTarget=en')).cards.map((c) => c.text),
    ).toEqual(['fx-word-1']);
    expect((await listSaved(learner.cookie, '?q=fx-he')).cards.map((c) => c.text)).toEqual([
      'מילה-א',
    ]);
  });

  it('cards in Trash are hidden and come back when restored; admins see only a count', async () => {
    const learner = await signIn();
    const other = await signIn('user', 'other@example.test');
    const id = await termId('fx-word-1');
    await saveCards(learner, [
      { termId: id, langTarget: 'he' },
      { termId: id, langTarget: 'en' },
    ]);
    await saveCards(other, [{ termId: id, langTarget: 'he' }]);
    const { actor, terms } = await admin();
    expect((await terms.get(id)).savedCount).toBe(2); // distinct learners, never who
    await terms.trash(id, actor);
    expect((await listSaved(learner.cookie)).cards).toEqual([]);
    await terms.restore(id, actor);
    expect((await listSaved(learner.cookie)).total).toBe(2);
  });
});

describe('known terms (FR-L54, FR-L60–63)', () => {
  it('hides a known card only in the direction it was marked in (D-028)', async () => {
    const learner = await signIn();
    await markKnown(learner, [{ termId: await termId('fx-word-1'), langTarget: 'he' }]);
    const res = await authed(learner.cookie, '/practices/counts?langSource=en&langTarget=en');
    expect((await res.json<{ all: number }>()).all).toBe(7);
  });

  it('"Return to practices" removes one direction; langTarget is required', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    await markKnown(learner, [
      { termId: id, langTarget: 'he' },
      { termId: id, langTarget: 'en' },
    ]);
    const del = await authed(learner.cookie, `/me/known/${id}?langTarget=he`, { method: 'DELETE' });
    expect(await del.json()).toEqual({ removed: 1 });
    expect(await knownRows()).toEqual([
      { text: 'fx-word-1', lang_target: 'en', known_in_round: 1 },
    ]);
    expect((await authed(learner.cookie, `/me/known/${id}`, { method: 'DELETE' })).status).toBe(
      400,
    );
  });

  it('user A can’t read or change user B’s known terms', async () => {
    const a = await signIn('user', 'a@example.test');
    const b = await signIn('user', 'b@example.test');
    const id = await termId('fx-word-1');
    await markKnown(b, [{ termId: id, langTarget: 'he' }]);
    expect((await listKnown(a.cookie)).terms).toEqual([]);
    await authed(a.cookie, `/me/known/${id}?langTarget=he`, { method: 'DELETE' });
    await authed(a.cookie, '/me/known/restore', { method: 'POST', json: { filter: {} } });
    expect(await count('user_known_terms')).toBe(1);
  });

  it('restores by rows or by a filter, never touching terms in Trash', async () => {
    const learner = await signIn();
    const ids = await Promise.all(['fx-word-1', 'fx-word-2', 'fx-word-3'].map((t) => termId(t)));
    await markKnown(
      learner,
      ids.flatMap((id) => [
        { termId: id, langTarget: 'he' },
        { termId: id, langTarget: 'en' },
      ]),
    );
    const byRows = await authed(learner.cookie, '/me/known/restore', {
      method: 'POST',
      json: {
        marks: [
          { termId: ids[0], langTarget: 'he' },
          { termId: ids[0], langTarget: 'he' },
        ],
      },
    });
    expect(await byRows.json()).toEqual({ restored: 1 });
    const byFilter = await authed(learner.cookie, '/me/known/restore', {
      method: 'POST',
      json: { filter: { lang: 'en', langTarget: 'en', q: 'fx-word-2' } },
    });
    expect(await byFilter.json()).toEqual({ restored: 1 });
    const { actor, terms } = await admin();
    await terms.trash(ids[2]!, actor);
    const everything = await authed(learner.cookie, '/me/known/restore', {
      method: 'POST',
      json: { filter: {} },
    });
    expect(await everything.json()).toEqual({ restored: 2 }); // fx-word-1 → en, fx-word-2 → he
    expect((await knownRows()).map((r) => `${r.text}:${r.lang_target}`)).toEqual([
      'fx-word-3:en',
      'fx-word-3:he',
    ]);
    const bad = await authed(learner.cookie, '/me/known/restore', {
      method: 'POST',
      json: { termIds: [ids[0]] },
    });
    expect(bad.status).toBe(400);
  });

  it('shows the card in the marked direction, topics and the round', async () => {
    const learner = await signIn();
    await markKnown(learner, [
      { termId: await termId('fx-word-2'), langTarget: 'he', round: 2 },
      { termId: await termId('fx-word-1'), langTarget: 'en', round: 1 },
    ]);
    const { terms, total, nextCursor } = await listKnown(learner.cookie, '?sort=az');
    expect(total).toBe(2);
    expect(nextCursor).toBeNull();
    expect(terms.map((t) => t.text)).toEqual(['fx-word-1', 'fx-word-2']);
    expect(terms[0]).toMatchObject({
      langTarget: 'en',
      knownInRound: 1,
      targetDir: 'ltr',
      topics: [{ name: 'Home' }],
      card: {
        back: {
          kind: 'gloss',
          meanings: [{ translations: [], gloss: 'Gloss one' }],
        },
      },
    });
    expect(terms[1]).toMatchObject({
      knownInRound: 2,
      targetDir: 'rtl',
      card: { back: { kind: 'translation' } },
    });
  });

  it('searches text and translations, filters by language, direction and topic', async () => {
    const learner = await signIn();
    for (const t of ['fx-word-1', 'fx-word-3', 'fx-expr-1', 'מילה-א']) {
      await markKnown(learner, [
        { termId: await termId(t), langTarget: t === 'מילה-א' ? 'en' : 'he' },
      ]);
    }
    const names = async (q: string) =>
      (await listKnown(learner.cookie, q)).terms.map((i) => i.text).sort();
    expect(await names('?q=WORD-3')).toEqual(['fx-word-3']);
    expect(await names(`?q=${encodeURIComponent('ביטוי')}`)).toEqual(['fx-expr-1']);
    expect(await names('?q=fx-he')).toEqual(['מילה-א']); // its English translation
    expect(await names('?q=%25')).toEqual([]); // LIKE wildcards are literal
    expect(await names('?lang=he')).toEqual(['מילה-א']);
    expect(await names('?lang=en&langTarget=he')).toEqual(['fx-expr-1', 'fx-word-1', 'fx-word-3']);
    expect(await names('?langTarget=en')).toEqual(['מילה-א']);
    expect(await names(`?topicId=${await topicId('nature')}`)).toEqual(['fx-word-3']);
    expect(await names(`?topicId=${await topicId('other')}`)).toEqual(['fx-expr-1']); // no topic
    expect((await authed(learner.cookie, '/me/known?sort=random')).status).toBe(400);
    expect((await authed(learner.cookie, '/me/known?target=he')).status).toBe(400);
  });

  it('hides terms in Trash and shows them again after a restore', async () => {
    const learner = await signIn();
    const id = await termId('fx-word-1');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    const { actor, terms } = await admin();
    await terms.trash(id, actor);
    expect((await listKnown(learner.cookie)).terms).toHaveLength(0);
    await terms.restore(id, actor);
    expect((await listKnown(learner.cookie)).terms).toHaveLength(1);
  });

  it('paginates 50 at a time with a cursor, in every sort order', async () => {
    const { cookie, userId } = await signIn();
    // 60 synthetic terms, each known in two directions: 120 rows whose ties are broken by term
    // id and direction (D-028).
    const now = Date.now();
    const stmts = [];
    for (let i = 0; i < 60; i++) {
      const text = `bulk-${String(i).padStart(3, '0')}`;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO terms (id, lang, text, normalized_text, letters_text, created_at, updated_at)
           VALUES (?, 'en', ?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), text, text, text, now, now),
      );
    }
    await env.DB.batch(stmts);
    await env.DB.prepare(
      `INSERT INTO user_known_terms (user_id, term_id, lang_target, known_in_round, known_at)
       SELECT ?, t.id, l.value, 1, ? + CAST(substr(t.text, 6) AS INTEGER)
       FROM terms AS t, json_each('["en","he"]') AS l WHERE t.text LIKE 'bulk-%'`,
    )
      .bind(userId, now)
      .run();

    for (const sort of ['newest', 'oldest', 'az'] as const) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: KnownListResponse = await listKnown(
          cookie,
          `?sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        if (pages === 0) expect(page.total).toBe(120);
        else expect(page.total).toBeNull();
        seen.push(...page.terms.map((i) => `${i.text}:${i.langTarget}`));
        cursor = page.nextCursor;
        pages++;
      } while (cursor);
      expect(pages).toBe(3);
      expect(new Set(seen).size).toBe(120);
      if (sort === 'az') expect(seen).toEqual([...seen].sort());
      if (sort === 'oldest')
        expect(seen.map((s) => s.slice(0, 8))).toEqual([...seen.map((s) => s.slice(0, 8))].sort());
      if (sort === 'newest')
        expect(seen.map((s) => s.slice(0, 8))).toEqual(
          [...seen.map((s) => s.slice(0, 8))].sort().reverse(),
        );
    }
    expect((await authed(cookie, '/me/known?cursor=not-a-cursor')).status).toBe(400);
  });
});
