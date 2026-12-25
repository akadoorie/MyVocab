import { env } from 'cloudflare:test';
import type { AdminTerm, AdminTermListResponse } from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import {
  authed,
  count,
  markKnown,
  meaningOf,
  saveCards,
  seedFixtures,
  setSetting,
  signIn,
  termId,
  topicId,
} from './helpers';

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const create = (json: unknown) => req('/admin/terms', { method: 'POST', json });
const patch = (id: string, json: unknown) => req(`/admin/terms/${id}`, { method: 'PATCH', json });
const getTerm = async (id: string) => {
  const res = await req(`/admin/terms/${id}`);
  expect(res.status).toBe(200);
  return res.json<AdminTerm>();
};
const list = async (q = '') => {
  const res = await req(`/admin/terms${q}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json<AdminTermListResponse>();
};
const auditActions = async () =>
  (await env.DB.prepare('SELECT action FROM audit_log ORDER BY id').all()).results.map(
    (r) => r.action,
  );
const practiceCount = async (langSource: string, langTarget: string) =>
  (
    await (
      await req(`/practices/counts?langSource=${langSource}&langTarget=${langTarget}`)
    ).json<{
      all: number;
    }>()
  ).all;

describe('POST /api/admin/terms (New term)', () => {
  it('creates a term with its first meaning; new translations are terms with Card: No', async () => {
    const res = await create({
      lang: 'en',
      text: 'fx-new',
      isCard: true,
      topicIds: [await topicId('home')],
      firstMeaning: {
        glosses: { en: 'A new gloss' },
        translations: { he: ['מילה-חדשה', 'מילה-1'] },
        hints: ['A new hint.'],
      },
    });
    expect(res.status).toBe(201);
    const term = await res.json<AdminTerm>();
    expect(term).toMatchObject({
      text: 'fx-new',
      isCard: true,
      awaitingApproval: false,
      inSampleSet: false,
      topicIds: [await topicId('home')],
      version: 1,
      savedCount: 0,
    });
    expect(term.meanings).toHaveLength(1);
    expect(term.meanings[0]).toMatchObject({
      glosses: { en: 'A new gloss' },
      hints: ['A new hint.'],
      terms: [
        { lang: 'he', text: 'מילה-חדשה', isCard: false },
        { lang: 'he', text: 'מילה-1', isCard: false },
      ],
    });
    // מילה-1 already existed: it was linked, not duplicated.
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM terms WHERE text = 'מילה-1'").first(),
    ).toEqual({ n: 1 });
    expect(term.playableTargets.sort()).toEqual(['en', 'he']);
    expect(await auditActions()).toEqual(['term.create']);
    // Playable at once: the derived rows were rebuilt with the change.
    expect(await practiceCount('en', 'he')).toBe(8);
  });

  it('refuses duplicates, unknown topics and bad fields', async () => {
    const dup = await create({ lang: 'en', text: 'FX-Word-1' });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { details: { reason: 'duplicate' } } });
    expect((await create({ lang: 'en', text: 'fx-x', topicIds: [999] })).status).toBe(400);
    expect((await create({ lang: 'fr', text: 'fx-x' })).status).toBe(400);
    expect((await create({ lang: 'en', text: '   ' })).status).toBe(400);
    expect((await create({ lang: 'en', text: 'fx-x', status: 'published' })).status).toBe(400);
    expect(await count('audit_log')).toBe(0);
  });

  it('flags mixed scripts and terms that play nowhere', async () => {
    const res = await create({ lang: 'en', text: 'fxמילה' });
    const term = await res.json<AdminTerm>();
    expect(term.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['MIXED_SCRIPT', 'NOT_PLAYABLE']),
    );
    expect(term.playableTargets).toEqual([]);
  });
});

describe('PATCH /api/admin/terms/:id (optimistic concurrency)', () => {
  it('changes the card switch, topics and sample set, bumps the version and audits before and after', async () => {
    const id = await termId('fx-word-1');
    const before = await getTerm(id);
    const res = await patch(id, {
      version: before.version,
      isCard: false,
      topicIds: [await topicId('nature')],
      inSampleSet: false,
    });
    expect(res.status).toBe(200);
    const after = await res.json<AdminTerm>();
    expect(after).toMatchObject({
      version: 2,
      isCard: false,
      inSampleSet: false,
      topicIds: [await topicId('nature')],
    });
    expect(await practiceCount('en', 'he')).toBe(6);
    const audit = await env.DB.prepare(
      "SELECT details FROM audit_log WHERE action = 'term.update'",
    ).first<{
      details: string;
    }>();
    expect(JSON.parse(audit!.details)).toMatchObject({
      changes: { isCard: { before: true, after: false } },
    });
  });

  it('sets a literal translation, and "same as the translation" only with exactly one translation', async () => {
    const id = await termId('fx-word-1');
    const t1 = await getTerm(id);
    const lit = await patch(id, { version: t1.version, literal: { he: ['מילולית'] } });
    expect((await lit.json<AdminTerm>()).literal).toEqual({ he: ['מילולית'] });
    const same = await patch(id, { version: 2, literal: {}, literalSameAsTranslation: ['he'] });
    expect(same.status).toBe(200);
    // fx-word-2 has two Hebrew translations (one per meaning).
    const two = await termId('fx-word-2');
    const refused = await patch(two, { version: 1, literalSameAsTranslation: ['he'] });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toMatch(/exactly one translation/);
  });

  it('a stale version gets 409 and writes nothing', async () => {
    const id = await termId('fx-word-1');
    expect((await patch(id, { version: 1, isCard: false })).status).toBe(200);
    const stale = await patch(id, { version: 1, inSampleSet: false });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { details: { reason: 'stale' } } });
    expect((await getTerm(id)).inSampleSet).toBe(true);
    expect(await auditActions()).toEqual(['term.update']);
  });

  it('renaming checks duplicates; a patch that changes nothing writes nothing', async () => {
    const id = await termId('fx-word-1');
    expect((await patch(id, { version: 1, text: 'fx-word-2' })).status).toBe(409);
    expect((await patch(id, { version: 1, lang: 'he' })).status).toBe(400);
    const same = await patch(id, { version: 1, isCard: true });
    expect((await same.json<AdminTerm>()).version).toBe(1);
    expect(await count('audit_log')).toBe(0);
    const renamed = await patch(id, { version: 1, text: 'fx-word-one' });
    expect((await renamed.json<AdminTerm>()).text).toBe('fx-word-one');
  });
});

describe('meanings', () => {
  it('adds a translation to a meaning (find or create), and it shows on the card', async () => {
    const id = await termId('fx-word-4');
    const meaning = await meaningOf('fx-word-4');
    const res = await req(`/admin/meanings/${meaning}/terms`, {
      method: 'POST',
      json: { lang: 'he', text: 'מילה-4' },
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ created: true });
    const term = await getTerm(id);
    expect(term.meanings[0]!.terms).toEqual([
      expect.objectContaining({ lang: 'he', text: 'מילה-4', isCard: false }),
    ]);
    expect(term.playableTargets).toContain('he');
    expect(await auditActions()).toEqual(['meaning.add_term']);
  });

  it('a shared meaning is "also used by" its other terms; removing the last term removes the meaning', async () => {
    const he = await termId('מילה-1');
    const meaning = await meaningOf('fx-word-1');
    const heTerm = await getTerm(he);
    expect(heTerm.meanings[0]).toMatchObject({
      meaningId: meaning,
      glosses: { en: 'Gloss one' },
      terms: [expect.objectContaining({ text: 'fx-word-1', isCard: true })],
    });
    // Unlink מילה-1: fx-word-1 loses its Hebrew translation (but keeps its gloss).
    await req(`/admin/meanings/${meaning}/terms/${he}`, { method: 'DELETE' });
    expect(await practiceCount('en', 'he')).toBe(6);
    // Unlink fx-word-1 too: the meaning has no term left and goes, with its gloss.
    const one = await termId('fx-word-1');
    await req(`/admin/terms/${one}/meanings/${meaning}`, { method: 'DELETE' });
    expect(
      await env.DB.prepare('SELECT id FROM meanings WHERE id = ?').bind(meaning).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare('SELECT * FROM meaning_glosses WHERE meaning_id = ?')
        .bind(meaning)
        .first(),
    ).toBeNull();
    expect((await getTerm(one)).meanings).toEqual([]);
  });

  it('adds a new meaning or joins an existing one, and orders the term’s meanings', async () => {
    const id = await termId('fx-word-3');
    const joined = await req(`/admin/terms/${id}/meanings`, {
      method: 'POST',
      json: { meaningId: await meaningOf('fx-word-5') },
    });
    expect(joined.status).toBe(201);
    const fresh = await req(`/admin/terms/${id}/meanings`, {
      method: 'POST',
      json: { meaning: { glosses: { he: 'פירוש' } } },
    });
    const term = await fresh.json<AdminTerm>();
    expect(term.meanings).toHaveLength(3);
    const order = [...term.meanings].reverse().map((m) => m.meaningId);
    const ordered = await req(`/admin/terms/${id}/meanings/order`, {
      method: 'PUT',
      json: { meaningIds: order },
    });
    expect((await ordered.json<AdminTerm>()).meanings.map((m) => m.meaningId)).toEqual(order);
    const bad = await req(`/admin/terms/${id}/meanings/order`, {
      method: 'PUT',
      json: { meaningIds: order.slice(1) },
    });
    expect(bad.status).toBe(400);
  });

  it('a new meaning is saved with all its content in one step, last (D-148)', async () => {
    const id = await termId('fx-word-3');
    const before = (await getTerm(id)).meanings.length;
    const res = await req(`/admin/terms/${id}/meanings`, {
      method: 'POST',
      json: {
        meaning: {
          glosses: { he: 'פירוש חדש', en: 'A new sense' },
          // An existing term, a new one (twice: linked once), and a synonym in the own language.
          translations: { he: ['מילה-1', 'מילה-חדשה', 'מילה-חדשה'], en: ['fx-synonym-new'] },
          hints: ['A **bold** hint.'],
          otherSynonyms: ['loosely'],
        },
      },
    });
    expect(res.status).toBe(201);
    const term = await res.json<AdminTerm>();
    expect(term.meanings).toHaveLength(before + 1);
    expect(term.meanings.at(-1)).toMatchObject({
      glosses: { he: 'פירוש חדש', en: 'A new sense' },
      hints: ['A **bold** hint.'],
      otherSynonyms: ['loosely'],
    });
    const terms = term.meanings.at(-1)!.terms;
    expect(terms).toHaveLength(3);
    expect(terms).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ termId: await termId('מילה-1'), lang: 'he' }),
        expect.objectContaining({ lang: 'he', text: 'מילה-חדשה', isCard: false }),
        expect.objectContaining({ lang: 'en', text: 'fx-synonym-new', isCard: false }),
      ]),
    );
    expect(await auditActions()).toEqual(['meaning.create']);
  });

  it('a new meaning with only a gloss in the term’s own language is saved: a gloss card (D-153)', async () => {
    const id = await termId('fx-word-3');
    const before = (await getTerm(id)).meanings.length;
    const res = await req(`/admin/terms/${id}/meanings`, {
      method: 'POST',
      json: { meaning: { glosses: { en: 'Only an English explanation' } } },
    });
    expect(res.status).toBe(201);
    const term = await res.json<AdminTerm>();
    expect(term.meanings).toHaveLength(before + 1);
    expect(term.meanings.at(-1)).toMatchObject({
      glosses: { en: 'Only an English explanation' },
      terms: [],
    });
    // Nothing in any other language: the warning still says so.
    expect(term.warnings).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: `meanings[${before}]` })]),
    );
  });

  it('a new meaning no card can show, or breaking a rule, is refused; nothing is saved', async () => {
    const id = await termId('fx-word-3');
    const before = (await getTerm(id)).meanings.length;
    const add = (json: unknown) => req(`/admin/terms/${id}/meanings`, { method: 'POST', json });
    // Empty, a blank gloss, or only synonyms and hints: no card can show it.
    expect((await add({})).status).toBe(400);
    expect((await add({ meaning: {} })).status).toBe(400);
    expect((await add({ meaning: { glosses: { he: '   ' } } })).status).toBe(400);
    expect(
      (
        await add({
          meaning: { translations: { en: ['fx-word-4'] }, hints: ['h'], otherSynonyms: ['o'] },
        })
      ).status,
    ).toBe(400);
    // A hint with an unpaired ** (D-143).
    expect(
      (await add({ meaning: { glosses: { he: 'פירוש' }, hints: ['**unpaired'] } })).status,
    ).toBe(400);
    // Both a join and a new meaning.
    expect(
      (await add({ meaningId: await meaningOf('fx-word-5'), meaning: { glosses: { he: 'x' } } }))
        .status,
    ).toBe(400);
    expect((await getTerm(id)).meanings).toHaveLength(before);
    expect(await auditActions()).toEqual([]);
  });

  it('edits glosses with the meaning’s version, and the term’s lists in a meaning', async () => {
    const id = await termId('fx-word-3');
    const meaning = await meaningOf('fx-word-3');
    const term = await getTerm(id);
    const version = term.meanings[0]!.version;
    const res = await req(`/admin/meanings/${meaning}`, {
      method: 'PATCH',
      json: { version, glosses: { en: 'Now explained', he: 'פירוש' } },
    });
    expect(res.status).toBe(200);
    expect(await practiceCount('en', 'en')).toBe(8); // fx-word-3 now plays EN → EN
    const stale = await req(`/admin/meanings/${meaning}`, {
      method: 'PATCH',
      json: { version, glosses: { en: null } },
    });
    expect(stale.status).toBe(409);
    const lists = await req(`/admin/terms/${id}/meanings/${meaning}`, {
      method: 'PATCH',
      json: { version: term.version, hints: ['A hint.'], otherSynonyms: ['alt'] },
    });
    expect(lists.status).toBe(200);
    // Bold marks in a hint come in pairs (D-143): a lone ** is refused, nothing saved.
    const unpaired = await req(`/admin/terms/${id}/meanings/${meaning}`, {
      method: 'PATCH',
      json: { version: (await getTerm(id)).version, hints: ['An **unclosed hint.'] },
    });
    expect(unpaired.status).toBe(400);
    expect(JSON.stringify(await unpaired.json())).toMatch(/pairs/);
    const after = await getTerm(id);
    expect(after.meanings[0]).toMatchObject({ hints: ['A hint.'], otherSynonyms: ['alt'] });
    expect(await auditActions()).toEqual(['meaning.update', 'term.update']);
  });

  it('orders a language’s terms on a meaning', async () => {
    const meaning = await meaningOf('fx-word-1');
    await req(`/admin/meanings/${meaning}/terms`, {
      method: 'POST',
      json: { lang: 'he', text: 'מילה-1ב' },
    });
    const ids = [await termId('מילה-1ב'), await termId('מילה-1')];
    const res = await req(`/admin/meanings/${meaning}/terms/order`, {
      method: 'PUT',
      json: { lang: 'he', termIds: ids },
    });
    expect(res.status).toBe(200);
    const term = await getTerm(await termId('fx-word-1'));
    expect(term.meanings[0]!.terms.map((t) => t.text)).toEqual(['מילה-1ב', 'מילה-1']);
  });

  it('the "Is it one of these?" lookup finds a term with its meanings', async () => {
    const res = await req(`/admin/terms/lookup?lang=en&text=${encodeURIComponent('FX-word-2')}`);
    const { term } = await res.json<{
      term: { meanings: { terms: { text: string }[] }[] } | null;
    }>();
    expect(term?.meanings.map((m) => m.terms.map((t) => t.text))).toEqual([
      ['מילה-2א'],
      ['מילה-2ב'],
    ]);
    const none = await req('/admin/terms/lookup?lang=en&text=nothing-here');
    expect(await none.json()).toEqual({ term: null });
  });
});

describe('approval (agent content)', () => {
  it('approve clears the flag on the term and the awaiting terms linked to it', async () => {
    const one = await termId('fx-word-1');
    const he = await termId('מילה-1');
    await env.DB.prepare(`UPDATE terms SET awaiting_approval = 1 WHERE id IN (?, ?)`)
      .bind(one, he)
      .run();
    await createContainer(env.DB).derived.rebuildAll();
    expect(await practiceCount('en', 'he')).toBe(6); // awaiting terms are not played
    expect((await list('?awaitingApproval=true')).terms.map((t) => t.text).sort()).toEqual([
      'fx-word-1',
      'מילה-1',
    ]);
    const res = await req(`/admin/terms/${one}/approve`, { method: 'POST', json: {} });
    expect(res.status).toBe(200);
    expect((await list('?awaitingApproval=true')).terms).toEqual([]);
    expect(await practiceCount('en', 'he')).toBe(7);
    expect(await auditActions()).toEqual(['term.approve']);
  });
});

describe('bulk topics (FR-A10a)', () => {
  it('adds and removes a topic for many terms, skipping a topic that can’t be combined', async () => {
    const ids = await Promise.all(['fx-word-1', 'fx-word-3', 'fx-word-4'].map((t) => termId(t)));
    const nature = await topicId('nature');
    const add = await req('/admin/terms/topics', {
      method: 'POST',
      json: { termIds: ids, add: nature },
    });
    expect(await add.json()).toEqual({ changed: 2, unchanged: 1, skipped: 0 });
    const counts = await (
      await req('/practices/counts?langSource=en&langTarget=he')
    ).json<{
      topics: Record<string, number>;
    }>();
    expect(counts.topics[String(nature)]).toBe(3);
    const remove = await req('/admin/terms/topics', {
      method: 'POST',
      json: { termIds: ids, remove: nature },
    });
    expect(await remove.json()).toEqual({ changed: 3, unchanged: 0, skipped: 0 });

    // "expressions" can't be combined with "home" (paired in the test below's setup).
    const expressions = await topicId('expressions');
    await env.DB.prepare('UPDATE topics SET excludes_topic_id = ? WHERE id = ?')
      .bind(await topicId('home'), expressions)
      .run();
    await env.DB.prepare('UPDATE topics SET excludes_topic_id = ? WHERE id = ?')
      .bind(expressions, await topicId('home'))
      .run();
    const skipped = await req('/admin/terms/topics', {
      method: 'POST',
      json: { termIds: ids, add: expressions },
    });
    expect(await skipped.json()).toEqual({ changed: 2, unchanged: 0, skipped: 1 }); // fx-word-1 is in Home
    expect(
      (await req('/admin/terms/topics', { method: 'POST', json: { termIds: ids } })).status,
    ).toBe(400);
  });
});

describe('GET /api/admin/terms', () => {
  it('filters by language, card, gap, search and topic', async () => {
    const texts = async (q: string) => (await list(q)).terms.map((t) => t.text).sort();
    expect(await texts('?lang=he&isCard=true')).toEqual(['מילה-א']);
    expect(await texts('?isCard=false&lang=en')).toEqual(['fx-draft', 'fx-he-a']);
    // The stored gaps are gone (D-301): their filter values are refused.
    expect((await req('/admin/terms?gap=no_translation:he')).status).toBe(400);
    // Not playable: no ready card in that language, looked up instead of stored (D-296).
    expect(await texts('?lang=en&gap=not_playable:he')).toEqual(['fx-word-4']);
    expect(await texts('?lang=en&gap=not_playable:en')).toEqual(['fx-he-a', 'fx-word-3']);
    expect(await texts('?multipleMeanings=true')).toEqual(['fx-word-2']);
    expect(await texts(`?topicId=${await topicId('nature')}`)).toEqual(['fx-word-3', 'fx-word-5']);
    // "Other" (built in): the terms with no topic.
    expect(await texts(`?lang=en&topicId=${await topicId('other')}`)).toEqual([
      'fx-expr-1',
      'fx-he-a',
      'fx-word-4',
      'fx-word-7',
    ]);
    expect(await texts('?q=word-3')).toEqual(['fx-word-3']);
    expect(await texts('?q=%25')).toEqual([]);
    const row = (await list('?q=fx-word-2')).terms[0];
    expect(row).toMatchObject({
      translationCounts: { he: 2 },
      glossLangs: ['en'],
      multipleMeanings: true,
    });
    expect((await req('/admin/terms?gap=bad')).status).toBe(400);
  });

  it('a pasted ID finds that term, or the terms of that meaning, whatever the other filters', async () => {
    const texts = async (q: string) => (await list(q)).terms.map((t) => t.text).sort();
    const id = await termId('fx-word-3');
    expect(await texts(`?q=${id}`)).toEqual(['fx-word-3']);
    // Any case, spaces around it, and filters it doesn't fit.
    expect(await texts(`?q=%20${id.toUpperCase()}%20&lang=he&gap=no_meanings`)).toEqual([
      'fx-word-3',
    ]);
    const meaning = await meaningOf('fx-word-2');
    const users = (
      await env.DB.prepare(
        `SELECT t.text FROM term_meanings tm JOIN terms t ON t.id = tm.term_id WHERE tm.meaning_id = ?`,
      )
        .bind(meaning)
        .all<{ text: string }>()
    ).results.map((r) => r.text);
    expect(users.length).toBeGreaterThan(1);
    expect(await texts(`?q=${meaning}&lang=en`)).toEqual(users.sort());
    expect((await list(`?q=${meaning}`)).total).toBe(users.length);
    expect(await texts(`?q=${crypto.randomUUID()}`)).toEqual([]);
    expect(await texts(`?q=${id.slice(0, 8)}`)).toEqual([]); // part of an ID is a text search
    // A term in Trash isn't listed.
    expect((await req(`/admin/terms/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect(await texts(`?q=${id}`)).toEqual([]);
  });

  it('"No meanings" lists the live terms without a meaning', async () => {
    const texts = async (q: string) => (await list(q)).terms.map((t) => t.text);
    const before = await texts('?gap=no_meanings');
    const made = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-bare' },
    });
    expect(made.status).toBe(201);
    expect(await texts('?gap=no_meanings')).toEqual(expect.arrayContaining([...before, 'fx-bare']));
    expect(await texts('?gap=no_meanings')).not.toContain('fx-word-2');
    expect((await list('?gap=no_meanings')).total).toBe(before.length + 1);
    expect((await req('/admin/terms?gap=no_meanings:en')).status).toBe(400);
  });

  it('paginates with a cursor in every sort, Hebrew texts included', async () => {
    const now = Date.now();
    const stmts = [];
    for (let i = 0; i < 60; i++) {
      const text = `מונח-${String(i).padStart(3, '0')}`;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO terms (id, lang, text, normalized_text, letters_text, created_at, updated_at) VALUES (?, 'he', ?, ?, ?, ?, ?)`,
        ).bind(crypto.randomUUID(), text, text, text, now + i, now + i),
      );
    }
    await env.DB.batch(stmts);
    for (const sort of ['text', 'updated', 'created', 'saved']) {
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const page: AdminTermListResponse = await list(
          `?lang=he&sort=${sort}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
        );
        seen.push(...page.terms.map((t) => t.termId));
        if (pages === 0) expect(page.total).toBe(70); // and the 10 Hebrew fixture terms
        cursor = page.nextCursor;
        pages++;
      } while (cursor);
      expect(new Set(seen).size, sort).toBe(70);
      expect(pages).toBe(2);
    }
    expect((await req('/admin/terms?cursor=not-a-cursor')).status).toBe(400);
  });

  it('shows how many learners saved a term, sorts by it, and never says who', async () => {
    const two = await termId('fx-word-2');
    for (const email of ['a@example.test', 'b@example.test']) {
      const learner = await signIn('user', email);
      await saveCards(learner, [{ termId: two, langTarget: 'he' }]);
    }
    const page = await list('?sort=saved');
    expect(page.terms[0]).toMatchObject({ termId: two, savedCount: 2 });
    expect(JSON.stringify(page)).not.toContain('example.test');
    expect((await getTerm(two)).savedCount).toBe(2);
  });
});

describe('Trash (FR-A20–24)', () => {
  it('delete hides a term from practices and known lists; restore brings it back', async () => {
    const learner = await signIn('user');
    const id = await termId('fx-word-1');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    const before = await practiceCount('en', 'en');

    expect((await req(`/admin/terms/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await req(`/admin/terms/${id}`)).status).toBe(404);
    const known = await (await authed(learner.cookie, '/me/known')).json<{ terms: unknown[] }>();
    expect(known.terms).toHaveLength(0);
    expect(await practiceCount('en', 'en')).toBe(before - 1);

    const trash = await (
      await req('/admin/trash')
    ).json<{
      terms: { termId: string; deletedBy: { id: string }; purgeAt: number; deletedAt: number }[];
    }>();
    expect(trash.terms[0]).toMatchObject({ termId: id, deletedBy: { id: admin.userId } });
    expect(trash.terms[0]!.purgeAt - trash.terms[0]!.deletedAt).toBe(24 * 3600_000);

    expect((await req(`/admin/trash/${id}/restore`, { method: 'POST', json: {} })).status).toBe(
      200,
    );
    const restored = await (await authed(learner.cookie, '/me/known')).json<{ terms: unknown[] }>();
    expect(restored.terms).toHaveLength(1);
    expect(await practiceCount('en', 'en')).toBe(before);
    expect(await auditActions()).toEqual(['term.trash', 'term.restore']);
    const snapshot = await env.DB.prepare(
      "SELECT details FROM audit_log WHERE action = 'term.trash'",
    ).first<{
      details: string;
    }>();
    expect(JSON.parse(snapshot!.details).snapshot).toMatchObject({
      termId: id,
      text: 'fx-word-1',
      topics: ['home'],
      meanings: [{ glosses: { en: 'Gloss one' }, terms: [{ lang: 'he', text: 'מילה-1' }] }],
    });
  });

  it('restore is blocked while a live duplicate exists', async () => {
    const id = await termId('fx-word-1');
    await req(`/admin/terms/${id}`, { method: 'DELETE' });
    expect((await create({ lang: 'en', text: 'fx-word-1' })).status).toBe(201);
    const res = await req(`/admin/trash/${id}/restore`, { method: 'POST', json: {} });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { reason: 'duplicate' } } });
  });

  it('purge needs the typed confirmation, cascades and keeps a snapshot', async () => {
    const learner = await signIn('user');
    const id = await termId('fx-word-1');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    await saveCards(learner, [{ termId: id, langTarget: 'he' }]);
    await req(`/admin/terms/${id}`, { method: 'DELETE' });
    expect((await req(`/admin/trash/${id}`, { method: 'DELETE', json: {} })).status).toBe(400);
    expect(
      (await req(`/admin/trash/${id}`, { method: 'DELETE', json: { confirm: 'PURGE' } })).status,
    ).toBe(200);
    expect(await count('user_known_terms')).toBe(0);
    expect(await count('user_saved_cards')).toBe(0);
    for (const table of [
      'term_topics',
      'term_meanings',
      'term_cards',
      'practice_pool',
      'term_search_words',
    ]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE term_id = ?`)
        .bind(id)
        .first<{ n: number }>();
      expect(row?.n, table).toBe(0);
    }
    // מילה-1 stays, on its meaning, without fx-word-1.
    expect((await getTerm(await termId('מילה-1'))).meanings[0]!.terms).toEqual([]);
    expect(await auditActions()).toEqual(['term.trash', 'term.purge']);
    const live = await termId('fx-word-2');
    expect(
      (await req(`/admin/trash/${live}`, { method: 'DELETE', json: { confirm: 'PURGE' } })).status,
    ).toBe(404);
  });

  it('the hourly cron purges only terms older than the retention, with snapshots', async () => {
    // Audit entries about users and guests go after 30 days; admin and content history stays.
    const day = 24 * 3600_000;
    const monthAgo = Date.now() - 31 * day;
    await env.DB.prepare(
      "INSERT INTO audit_log (actor_email, action, entity_type, entity_id, created_at) VALUES (NULL, 'limit.exceeded', 'usage', 'old-limit', ?), (NULL, 'limit.exceeded', 'usage', 'new-limit', ?), (NULL, 'user.self_delete', 'user', 'old-user', ?), ('admin@example.com', 'term.update', 'term', 'old-term', ?)",
    )
      .bind(monthAgo, Date.now() - 29 * day, monthAgo, monthAgo)
      .run();
    await setSetting('trash.retentionHours', 2);
    const old = await termId('fx-word-1');
    const recent = await termId('fx-word-2');
    await req(`/admin/terms/${old}`, { method: 'DELETE' });
    await req(`/admin/terms/${recent}`, { method: 'DELETE' });
    await env.DB.prepare('UPDATE terms SET deleted_at = ? WHERE id = ?')
      .bind(Date.now() - 3 * 3600_000, old)
      .run();
    // Old usage counters go too; recent ones stay.
    await env.DB.prepare(
      "INSERT INTO usage_counters (subject, period, count, updated_at) VALUES ('ip:x', 'h:2000-01-01T00', 1, 0), ('user:y', 'd:2000-01-01', 5, 0), ('user:y', 'saved:2000-01-01', 5, 0), ('ip:z', ?, 1, 0)",
    )
      .bind(`h:${new Date().toISOString().slice(0, 13)}`)
      .run();

    const result = await createContainer(env.DB).maintenance.hourly();
    expect(result).toMatchObject({ purged: 1, usageRows: 3, auditRows: 2 });
    expect(await env.DB.prepare('SELECT id FROM terms WHERE id = ?').bind(old).first()).toBeNull();
    expect(
      await env.DB.prepare('SELECT id FROM terms WHERE id = ?').bind(recent).first(),
    ).not.toBeNull();
    const purge = await env.DB.prepare(
      "SELECT actor_user_id, details FROM audit_log WHERE action = 'term.purge'",
    ).first<{
      actor_user_id: string | null;
      details: string;
    }>();
    expect(purge?.actor_user_id).toBeNull();
    expect(JSON.parse(purge!.details)).toMatchObject({ auto: true, snapshot: { termId: old } });
    expect(await count('usage_counters')).toBe(1);
    const left = await env.DB.prepare(
      "SELECT entity_id, actor_email FROM audit_log WHERE entity_id IN ('old-limit', 'new-limit', 'old-user', 'old-term') ORDER BY entity_id",
    ).all();
    expect(left.results).toEqual([
      { entity_id: 'new-limit', actor_email: null },
      { entity_id: 'old-term', actor_email: 'admin@example.com' },
    ]);
  });

  it('the hourly cron also finishes derived rebuilds left pending', async () => {
    const id = await termId('fx-word-1');
    await env.DB.prepare('DELETE FROM term_cards WHERE term_id = ?').bind(id).run();
    await env.DB.prepare('INSERT INTO term_derived_pending (term_id, marked_at) VALUES (?, 0)')
      .bind(id)
      .run();
    const result = await createContainer(env.DB).maintenance.hourly();
    expect(result.rebuilt).toBe(1);
    expect(await count('term_derived_pending')).toBe(0);
    const cards = await env.DB.prepare('SELECT COUNT(*) AS n FROM term_cards WHERE term_id = ?')
      .bind(id)
      .first<{ n: number }>();
    expect(cards?.n).toBe(2);
  });
});

describe('the sample set on terms (D-038)', () => {
  it('a new term starts outside the sample set unless ticked; the list filters by it', async () => {
    const plain = await (await create({ lang: 'en', text: 'fx-plain' })).json<AdminTerm>();
    expect(plain.inSampleSet).toBe(false);
    const ticked = await (
      await create({ lang: 'en', text: 'fx-ticked', inSampleSet: true })
    ).json<AdminTerm>();
    expect(ticked.inSampleSet).toBe(true);
    const texts = (await list('?inSampleSet=false')).terms.map((t) => t.text);
    expect(texts).toContain('fx-plain');
    expect(texts).not.toContain('fx-ticked');
  });

  it('the dashboard counts terms and what guests can play per direction', async () => {
    await patch(await termId('fx-word-1'), { version: 1, inSampleSet: false });
    const stats = await (
      await req('/admin/stats')
    ).json<{
      terms: {
        total: number;
        notCards: number;
        sampleSet: number;
        multipleMeanings: number;
        sampleByDirection: { langSource: string; langTarget: string; count: number }[];
      };
    }>();
    expect(stats.terms).toMatchObject({ total: 20, notCards: 11, multipleMeanings: 1 });
    expect(stats.terms.sampleByDirection).toEqual(
      expect.arrayContaining([
        { langSource: 'en', langTarget: 'he', count: 6 },
        { langSource: 'he', langTarget: 'en', count: 1 },
      ]),
    );
  });
});
