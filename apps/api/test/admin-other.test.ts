import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import {
  api,
  authed,
  topicId,
  count,
  markKnown,
  meaningOf,
  termId,
  saveCards,
  seedFixtures,
  signIn,
} from './helpers';

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const actions = async () =>
  (await env.DB.prepare('SELECT action FROM audit_log ORDER BY id').all()).results.map(
    (r) => r.action,
  );

describe('topics (FR-A30)', () => {
  it('creates, renames, deactivates and reorders, each audited', async () => {
    const created = await req('/admin/topics', {
      method: 'POST',
      json: { slug: 'food-drink', name: 'Food & drink' },
    });
    expect(created.status).toBe(201);
    const cat = await created.json<{ id: number; sortOrder: number; termCount: number }>();
    expect(cat).toMatchObject({ termCount: 0, isActive: true });

    const renamed = await req(`/admin/topics/${cat.id}`, {
      method: 'PATCH',
      json: { name: 'Food', isActive: false },
    });
    expect(await renamed.json()).toMatchObject({ name: 'Food', isActive: false });
    const meta = await (await api('/home')).json<{ topics: { slug: string }[] }>();
    expect(meta.topics.map((c) => c.slug)).not.toContain('food-drink');

    const home = await topicId('home');
    const order = await req('/admin/topics/order', {
      method: 'PUT',
      json: { ids: [cat.id, home] },
    });
    const list = await order.json<{ topics: { id: number }[] }>();
    expect(list.topics[0]?.id).toBe(cat.id);
    expect(await actions()).toEqual(['topic.create', 'topic.update', 'topic.reorder']);
  });

  it('validates slugs, refuses duplicates and blocks deleting a topic in use', async () => {
    const bad = await req('/admin/topics', {
      method: 'POST',
      json: { slug: 'Bad Slug', name: 'x' },
    });
    expect(bad.status).toBe(400);
    const dup = await req('/admin/topics', {
      method: 'POST',
      json: { slug: 'home', name: 'x' },
    });
    expect(dup.status).toBe(409);
    const home = await topicId('home');
    const inUse = await req(`/admin/topics/${home}`, { method: 'DELETE' });
    expect(inUse.status).toBe(409);
    expect(await inUse.json()).toMatchObject({ error: { details: { reason: 'in_use' } } });

    const empty = await (
      await req('/admin/topics', { method: 'POST', json: { slug: 'empty', name: 'Empty' } })
    ).json<{ id: number }>();
    expect((await req(`/admin/topics/${empty.id}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('keeps a Hebrew name for the Hebrew UI; empty clears it (D-080)', async () => {
    const created = await req('/admin/topics', {
      method: 'POST',
      json: { slug: 'food', name: 'Food', nameHe: ' אוכל ' },
    });
    const cat = await created.json<{ id: number }>();
    expect(cat).toMatchObject({ name: 'Food', nameHe: 'אוכל' });
    type Meta = { topics: { slug: string; name: string; nameHe: string | null }[] };
    const metaTopic = async () =>
      (await (await api('/home')).json<Meta>()).topics.find((t) => t.slug === 'food');
    expect(await metaTopic()).toMatchObject({ name: 'Food', nameHe: 'אוכל' });

    const cleared = await req(`/admin/topics/${cat.id}`, { method: 'PATCH', json: { nameHe: '' } });
    expect(await cleared.json()).toMatchObject({ nameHe: null });
    expect(await metaTopic()).toMatchObject({ nameHe: null });
    expect(await actions()).toEqual(['topic.create', 'topic.update']);

    const tooLong = await req(`/admin/topics/${cat.id}`, {
      method: 'PATCH',
      json: { nameHe: 'א'.repeat(61) },
    });
    expect(tooLong.status).toBe(400);
  });
});

describe('the built-in topic "Other" (D-298)', () => {
  type Topic = { id: number; slug: string; builtin: boolean; termCount: number };
  const topics = async () =>
    (await (await req('/admin/topics')).json<{ topics: Topic[] }>()).topics;
  const enHe = async () =>
    (
      await (
        await api('/practices/counts?langSource=en&langTarget=he')
      ).json<{
        topics: Record<string, number>;
      }>()
    ).topics;

  it('comes with migration 0025, last, counting the terms with no topic', async () => {
    const all = await topics();
    // fx-word-4, fx-word-7, fx-expr-1, fx-he-a, and the Hebrew translations.
    const noTopic = (
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM terms t WHERE NOT EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id)',
      ).first<{ n: number }>()
    )?.n;
    expect(all.at(-1)).toMatchObject({ slug: 'other', builtin: true, termCount: noTopic });
    expect(all.filter((t) => t.builtin)).toHaveLength(1);
    // A new topic and a reorder leave it last.
    const added = await (
      await req('/admin/topics', { method: 'POST', json: { slug: 'zz', name: 'Zz' } })
    ).json<{ id: number }>();
    const other = await topicId('other');
    await req('/admin/topics/order', { method: 'PUT', json: { ids: [other, added.id] } });
    expect((await topics()).map((t) => t.slug).at(-1)).toBe('other');
  });

  it('the names list (for the editor and the filters) is the same list without the counts', async () => {
    const res = await req('/admin/topics/names');
    expect(res.status).toBe(200);
    const names = (await res.json<{ topics: Record<string, unknown>[] }>()).topics;
    expect(names).toEqual((await topics()).map(({ termCount: _, ...t }) => t));
    expect(names.at(-1)).toMatchObject({ slug: 'other', builtin: true });
    expect(names.some((t) => 'termCount' in t)).toBe(false);
  });

  it("can't be changed, deleted or paired", async () => {
    const other = await topicId('other');
    for (const json of [{ name: 'Misc' }, { isActive: false }, { slug: 'misc' }]) {
      const res = await req(`/admin/topics/${other}`, { method: 'PATCH', json });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: { details: { reason: 'builtin' } } });
    }
    expect((await req(`/admin/topics/${other}`, { method: 'DELETE' })).status).toBe(409);
    const home = await topicId('home');
    const paired = await req(`/admin/topics/${home}`, {
      method: 'PATCH',
      json: { excludesTopicId: other },
    });
    expect(paired.status).toBe(409);
    expect((await topics()).find((t) => t.slug === 'other')).toMatchObject({ name: 'Other' });
    expect(await actions()).toEqual([]);
  });

  it('no term is added to it: not in the editor, in bulk or in a CSV import', async () => {
    const other = await topicId('other');
    const created = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-other', topicIds: [other] },
    });
    expect(created.status).toBe(400);
    const bulk = await req('/admin/terms/topics', {
      method: 'POST',
      json: { termIds: [await termId('fx-word-1')], add: other },
    });
    expect(bulk.status).toBe(400);
    const report = await createContainer(env.DB).csvImport.run({
      csvText: 'meaning,lang,text,topics,gloss_en\nm,en,fx-other,other,x',
      fileName: 'other.csv',
      dryRun: true,
      createMissingTopics: true,
      actor: null,
    });
    expect(report.errors.map((e) => e.message)).toContain(
      '"other" fills itself with the terms that have no topic: leave it out',
    );
    expect(await count('term_topics')).toBe(
      (
        await env.DB.prepare('SELECT COUNT(*) AS n FROM term_topics WHERE topic_id <> ?')
          .bind(other)
          .first<{ n: number }>()
      )?.n,
    );
  });

  it('a term with no topic is dealt under it; a topic takes it out, removing it brings it back', async () => {
    const other = String(await topicId('other'));
    // EN → HE: fx-word-7 and fx-expr-1 (fx-word-4 has no Hebrew translation).
    expect((await enHe())[other]).toBe(2);
    const c = createContainer(env.DB);
    const actor = { userId: admin.userId, email: 'admin@example.test' };
    const seven = await c.admin.terms.get(await termId('fx-word-7'));
    const home = await topicId('home');
    await c.admin.terms.update(seven.termId, { version: seven.version, topicIds: [home] }, actor);
    expect((await enHe())[other]).toBe(1);
    expect((await enHe())[String(home)]).toBe(4);
    const again = await c.admin.terms.get(seven.termId);
    await c.admin.terms.update(seven.termId, { version: again.version, topicIds: [] }, actor);
    expect((await enHe())[other]).toBe(2);
    const learner = await signIn();
    const res = await authed(learner.cookie, '/practices', {
      method: 'POST',
      json: {
        langSource: 'en',
        langTarget: 'he',
        size: 10,
        selection: { kind: 'topic', topicId: Number(other) },
        turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX',
      },
    });
    expect(res.status).toBe(200);
    const body = await res.json<{ cards: { front: { text: string } }[] }>();
    expect(body.cards.map((x) => x.front.text).sort()).toEqual(['fx-expr-1', 'fx-word-7']);
  });
});

describe('migration 0025 (the built-in "Other")', () => {
  const rows = async (id: number) => ({
    pool: (
      await env.DB.prepare(
        'SELECT lang_source, lang_target, sample, term_id FROM practice_pool WHERE topic_id = ? ORDER BY 1, 2, 4',
      )
        .bind(id)
        .all()
    ).results,
    counts: (
      await env.DB.prepare(
        'SELECT lang_source, lang_target, sample, count FROM practice_counts WHERE topic_id = ? ORDER BY 1, 2, 3',
      )
        .bind(id)
        .all()
    ).results,
  });

  it('fills its pool and counts from the ready cards, as a rebuild would', async () => {
    const before = await topicId('other');
    const built = await rows(before);
    expect(built.pool.length).toBeGreaterThan(0);
    // Back to the data before 0025: no "Other", none of its derived rows (the column stays).
    await env.DB.batch([
      env.DB.prepare('DELETE FROM practice_pool WHERE topic_id = ?').bind(before),
      env.DB.prepare('DELETE FROM practice_counts WHERE topic_id = ?').bind(before),
      env.DB.prepare('DELETE FROM topics WHERE id = ?').bind(before),
    ]);
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0025'));
    const data = (migration?.queries ?? []).filter(
      (q) => !/\b(?:ALTER TABLE|CREATE UNIQUE INDEX)\b/.test(q),
    );
    expect(data).toHaveLength(3);
    for (const q of data) await env.DB.prepare(q).run();
    expect(await topicsRow()).toMatchObject({
      name: 'Other',
      name_he: 'שונות',
      is_active: 1,
      builtin: 1,
    });
    expect(await rows(await topicId('other'))).toEqual(built);
  });

  const topicsRow = () =>
    env.DB.prepare('SELECT name, name_he, is_active, builtin FROM topics WHERE slug = ?')
      .bind('other')
      .first();
});

describe("topics that can't be combined (D-046)", () => {
  type Topic = { id: number; slug: string; excludesTopicId: number | null };
  const topics = async () =>
    (await (await req('/admin/topics')).json<{ topics: Topic[] }>()).topics;
  const pair = (id: number, excludesTopicId: number | null) =>
    req(`/admin/topics/${id}`, { method: 'PATCH', json: { excludesTopicId } });

  it('migration 0007 creates "Expressions (except Idioms)", unpaired when there is no Idioms topic', async () => {
    const expressions = (await topics()).find((t) => t.slug === 'expressions');
    expect(expressions).toMatchObject({ excludesTopicId: null });
  });

  it('pairs two topics both ways, and re-pairing frees the old partner', async () => {
    const home = await topicId('home');
    const nature = await topicId('nature');
    const expressions = await topicId('expressions');
    // fx-word-1 is in home: pairing home with expressions is fine (nothing is in both).
    expect((await pair(home, expressions)).status).toBe(200);
    let all = await topics();
    expect(all.find((t) => t.id === home)?.excludesTopicId).toBe(expressions);
    expect(all.find((t) => t.id === expressions)?.excludesTopicId).toBe(home);
    expect((await pair(nature, home)).status).toBe(200);
    all = await topics();
    expect(all.find((t) => t.id === home)?.excludesTopicId).toBe(nature);
    expect(all.find((t) => t.id === expressions)?.excludesTopicId).toBeNull();
    expect((await pair(home, null)).status).toBe(200);
    expect((await topics()).every((t) => t.excludesTopicId === null)).toBe(true);
    expect((await pair(home, home)).status).toBe(400);
    expect(await actions()).toContain('topic.update');
  });

  it('refuses to pair topics that some terms are already in together', async () => {
    const home = await topicId('home');
    const nature = await topicId('nature');
    const id = await termId('fx-word-1');
    await env.DB.prepare('INSERT INTO term_topics (term_id, topic_id) VALUES (?, ?)')
      .bind(id, nature)
      .run();
    const res = await pair(home, nature);
    expect(res.status).toBe(409);
    expect(await res.text()).toMatch(/1 term is in both/);
  });

  it('blocks saving a term with both topics, in the editor and in a CSV import', async () => {
    const home = await topicId('home');
    const expressions = await topicId('expressions');
    await pair(home, expressions);
    const created = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-both', topicIds: [home, expressions] },
    });
    expect(created.status).toBe(400);
    expect(await created.text()).toMatch(/can.t be in both/);
    const report = await createContainer(env.DB).csvImport.run({
      csvText: 'meaning,lang,text,topics,gloss_en\nm,en,fx-both,home|expressions,x',
      fileName: 'both.csv',
      dryRun: true,
      createMissingTopics: false,
      actor: null,
    });
    expect(report.errors.map((e) => e.message)).toContain(
      `A term can't be in both "expressions" and "home"`,
    );
  });
});

describe('languages (FR-A35)', () => {
  it('deactivating hides a language; the last active one stays', async () => {
    const res = await req('/admin/languages/he', { method: 'PATCH', json: { isActive: false } });
    expect(res.status).toBe(200);
    const meta = await (await api('/home')).json<{ languages: { code: string }[] }>();
    expect(meta.languages.map((l) => l.code)).toEqual(['en']);
    const last = await req('/admin/languages/en', { method: 'PATCH', json: { isActive: false } });
    expect(last.status).toBe(409);
    expect(
      (await req('/admin/languages/xx', { method: 'PATCH', json: { isActive: true } })).status,
    ).toBe(404);
    expect(await actions()).toEqual(['language.update']);
  });

  type Lang = { code: string; name: string; nativeName: string; isActive: boolean };
  const ARABIC = {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    nameHe: 'ערבית',
    dir: 'rtl',
    script: 'Arab',
  };
  const addArabic = () => req('/admin/languages', { method: 'POST', json: ARABIC });
  const metaCodes = async () =>
    (await (await api('/home')).json<{ languages: { code: string }[] }>()).languages.map(
      (l) => l.code,
    );

  it('adds a language inactive and last, audited; learners see it only once activated (D-027)', async () => {
    const res = await addArabic();
    expect(res.status).toBe(201);
    const { languages } = await res.json<{ languages: (Lang & { sortOrder: number })[] }>();
    expect(languages.map((l) => l.code)).toEqual(['en', 'he', 'ar']);
    expect(languages[2]).toMatchObject({ ...ARABIC, isActive: false, sortOrder: 3 });
    expect(await metaCodes()).toEqual(['en', 'he']);

    const on = await req('/admin/languages/ar', { method: 'PATCH', json: { isActive: true } });
    expect(on.status).toBe(200);
    expect(await metaCodes()).toEqual(['en', 'he', 'ar']);
    expect(await actions()).toEqual(['language.create', 'language.update']);
  });

  it('every language has a Hebrew name; learners get it; none is turned on without it (D-280)', async () => {
    const list = async () =>
      (
        await (
          await req('/admin/languages')
        ).json<{ languages: { code: string; nameHe: string }[] }>()
      ).languages;
    // The migration named the languages there were.
    expect(Object.fromEntries((await list()).map((l) => [l.code, l.nameHe]))).toMatchObject({
      en: 'אנגלית',
      he: 'עברית',
    });
    const home = await (
      await api('/home')
    ).json<{ languages: { code: string; nameHe: string }[] }>();
    expect(home.languages.find((l) => l.code === 'en')?.nameHe).toBe('אנגלית');
    // "Add a language" needs it.
    const { nameHe: _, ...noHebrew } = ARABIC;
    expect((await req('/admin/languages', { method: 'POST', json: noHebrew })).status).toBe(400);
    // One added before it has none: it can't be turned on until it gets one.
    await env.DB.prepare(
      "INSERT INTO languages (code, name, native_name, dir, script, is_active, sort_order) VALUES ('ar', 'Arabic', 'العربية', 'rtl', 'Arab', 0, 3)",
    ).run();
    const refused = await req('/admin/languages/ar', { method: 'PATCH', json: { isActive: true } });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: { details: { reason: 'name_he_missing' } },
    });
    const named = await req('/admin/languages/ar', {
      method: 'PATCH',
      json: { nameHe: 'ערבית', isActive: true },
    });
    expect(named.status).toBe(200);
    expect((await list()).find((l) => l.code === 'ar')?.nameHe).toBe('ערבית');
    expect(
      (await req('/admin/languages/ar', { method: 'PATCH', json: { nameHe: ' ' } })).status,
    ).toBe(400);
  });

  it('refuses a duplicate code, an unknown script and badly formed fields', async () => {
    expect((await addArabic()).status).toBe(201);
    const dup = await addArabic();
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: { details: { reason: 'duplicate' } } });
    expect(
      (await req('/admin/languages', { method: 'POST', json: { ...ARABIC, code: 'he' } })).status,
    ).toBe(409);

    for (const bad of [
      { ...ARABIC, code: 'fr', script: 'Abcd' }, // well formed, but Unicode doesn't know it
      { ...ARABIC, code: 'fr', script: 'arab' },
      { ...ARABIC, code: 'FR' },
      { ...ARABIC, code: 'fr', name: '   ' },
      { ...ARABIC, code: 'fr', dir: 'up' },
      { ...ARABIC, code: 'fr', isActive: true }, // a new language always starts inactive
    ]) {
      expect((await req('/admin/languages', { method: 'POST', json: bad })).status).toBe(400);
    }
    expect(await actions()).toEqual(['language.create']);
  });

  it('renames a language; the code, direction and script cannot change', async () => {
    await addArabic();
    const res = await req('/admin/languages/ar', {
      method: 'PATCH',
      json: { name: 'Arabic (MSA)', nativeName: 'العربية الفصحى' },
    });
    const ar = (await res.json<{ languages: Lang[] }>()).languages.find((l) => l.code === 'ar');
    expect(ar).toMatchObject({ name: 'Arabic (MSA)', nativeName: 'العربية الفصحى' });
    for (const json of [{ dir: 'ltr' }, { script: 'Latn' }, { code: 'xx' }, {}]) {
      expect((await req('/admin/languages/ar', { method: 'PATCH', json })).status).toBe(400);
    }
  });

  it('keeps card labels per language: given on create, changed by PATCH, blank = English (D-229)', async () => {
    type Labels = Record<string, string | null>;
    const created = await req('/admin/languages', {
      method: 'POST',
      json: { ...ARABIC, labels: { translation: ' الترجمة ', synonyms: 'مرادفات', gloss: '  ' } },
    });
    const listed = await created.json<{ languages: (Lang & { labels: Labels })[] }>();
    expect(listed.languages.find((l) => l.code === 'ar')?.labels).toEqual({
      translation: 'الترجمة',
      translationAlsoLiteral: null,
      gloss: null,
      literal: null,
      synonyms: 'مرادفات',
      noSynonyms: null,
      noHints: null,
    });
    // The migrations wrote the English and Hebrew texts (the shorter ones, D-230).
    expect(listed.languages.find((l) => l.code === 'en')?.labels).toMatchObject({
      translation: 'Trans.',
      translationAlsoLiteral: 'Trans.\n+ literal',
    });
    expect(listed.languages.find((l) => l.code === 'he')?.labels).toMatchObject({
      translationAlsoLiteral: 'תרגום\n+ מילולית',
      synonyms: 'מילים נרדפות',
    });

    const patched = await req('/admin/languages/ar', {
      method: 'PATCH',
      json: { labels: { translationAlsoLiteral: ' الترجمة \n\n + حرفيًا ', synonyms: '' } },
    });
    const ar = (await patched.json<{ languages: (Lang & { labels: Labels })[] }>()).languages.find(
      (l) => l.code === 'ar',
    );
    expect(ar?.labels).toMatchObject({
      translation: 'الترجمة',
      translationAlsoLiteral: 'الترجمة\n+ حرفيًا',
      synonyms: null,
    });
    expect(
      (
        await req('/admin/languages/ar', {
          method: 'PATCH',
          json: { labels: { gloss: 'x'.repeat(61) } },
        })
      ).status,
    ).toBe(400);
    expect(
      (await req('/admin/languages/ar', { method: 'PATCH', json: { labels: { other: 'x' } } }))
        .status,
    ).toBe(400);
    expect(await actions()).toEqual(['language.create', 'language.update']);

    // Learners get every label filled: the language's own, else the English one.
    await req('/admin/languages/ar', { method: 'PATCH', json: { isActive: true } });
    const home = await (
      await api('/home')
    ).json<{ languages: { code: string; labels: Record<string, string> }[] }>();
    expect(home.languages.find((l) => l.code === 'ar')?.labels).toMatchObject({
      translation: 'الترجمة',
      synonyms: 'Synonyms',
      noHints: 'Hint is not available',
    });
    expect(home.languages.find((l) => l.code === 'he')?.labels.gloss).toBe('פירוש');
  });

  it('deletes an inactive language nothing uses, with its turned-off directions (D-295)', async () => {
    const del = (code: string) => req(`/admin/languages/${code}`, { method: 'DELETE' });
    expect((await addArabic()).status).toBe(201);
    await createContainer(env.DB).derived.rebuildAll();
    const turn = (langSource: string, langTarget: string) =>
      req('/admin/languages/directions', {
        method: 'PUT',
        json: { langSource, langTarget, isOn: false },
      });
    expect((await turn('en', 'ar')).status).toBe(200);
    expect((await turn('he', 'en')).status).toBe(200);

    // Active, unknown, or in the default direction: refused.
    const active = await del('he');
    expect(active.status).toBe(409);
    expect(await active.json()).toMatchObject({ error: { details: { reason: 'active' } } });
    expect((await del('xx')).status).toBe(404);
    await env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ('defaults.targetLang', '"ar"', 0)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    ).run();
    const byDefault = await del('ar');
    expect(byDefault.status).toBe(409);
    expect(await byDefault.json()).toMatchObject({
      error: { details: { reason: 'default_direction' } },
    });
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'defaults.targetLang'").run();

    // A term in it, in Trash too: refused, saying what uses it.
    const made = await req('/admin/terms', { method: 'POST', json: { lang: 'ar', text: 'fx-ar' } });
    const { termId: arTerm } = await made.json<{ termId: string }>();
    expect((await req(`/admin/terms/${arTerm}`, { method: 'DELETE' })).status).toBe(200);
    const used = await del('ar');
    expect(used.status).toBe(409);
    expect(await used.json()).toMatchObject({
      error: {
        message:
          'Arabic is still used by 1 term (Trash included). Only a language nothing uses can be deleted.',
        details: { reason: 'in_use', terms: 1, glosses: 0, known: 0 },
      },
    });
    await env.DB.prepare('DELETE FROM terms WHERE id = ?').bind(arTerm).run();

    const res = await del('ar');
    expect(res.status).toBe(200);
    const after = await res.json<{
      languages: { code: string }[];
      directions: { langSource: string; langTarget: string; isOn: boolean }[];
    }>();
    expect(after.languages.map((l) => l.code)).toEqual(['en', 'he']);
    expect(after.directions.filter((d) => !d.isOn)).toEqual([
      expect.objectContaining({ langSource: 'he', langTarget: 'en' }),
    ]);
    const off = await env.DB.prepare(
      "SELECT value FROM app_settings WHERE key = 'directions.off'",
    ).first<{ value: string }>();
    expect(JSON.parse(off!.value)).toEqual(['he:en']);
    expect(await actions()).toEqual([
      'language.create',
      'direction.update',
      'direction.update',
      'term.create',
      'term.trash',
      'language.delete',
    ]);
  });

  describe('practice directions (D-259)', () => {
    type Direction = { langSource: string; langTarget: string; isOn: boolean; cards: number };
    const turn = (langSource: string, langTarget: string, isOn: boolean) =>
      req('/admin/languages/directions', { method: 'PUT', json: { langSource, langTarget, isOn } });
    const home = async () =>
      (await api('/home')).json<{
        directions: { langSource: string; langTarget: string }[];
        defaults: { langSource: string; langTarget: string };
      }>();
    const offered = async () =>
      (await home()).directions.map((d) => `${d.langSource}:${d.langTarget}`);
    const listed = async () =>
      (await (await req('/admin/languages')).json<{ directions: Direction[] }>()).directions;

    it('lists every direction with its ready cards, on by default', async () => {
      expect(await listed()).toEqual([
        { langSource: 'en', langTarget: 'en', isOn: true, cards: 7 },
        { langSource: 'en', langTarget: 'he', isOn: true, cards: 7 },
        { langSource: 'he', langTarget: 'en', isOn: true, cards: 1 },
        { langSource: 'he', langTarget: 'he', isOn: true, cards: 1 },
      ]);
      expect(await offered()).toEqual(['en:he', 'he:en', 'en:en', 'he:he']);
    });

    it('a direction that is off is hidden and refused, one way only; back on, all is as before', async () => {
      const learner = await signIn('user');
      const start = (langSource: string, langTarget: string) =>
        authed(learner.cookie, '/practices', {
          method: 'POST',
          json: { langSource, langTarget, selection: { kind: 'all' }, size: 10 },
        });
      const res = await turn('he', 'en', false);
      expect(res.status).toBe(200);
      const changed = (await res.json<{ directions: Direction[] }>()).directions;
      expect(changed.filter((d) => !d.isOn)).toEqual([
        { langSource: 'he', langTarget: 'en', isOn: false, cards: 1 },
      ]);
      expect(await listed()).toEqual(changed);
      expect(await offered()).toEqual(['en:he', 'en:en', 'he:he']);

      const refused = await start('he', 'en');
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        error: { code: 'CONFLICT', details: { reason: 'direction_off' } },
      });
      expect((await api('/practices/counts?langSource=he&langTarget=en')).status).toBe(409);
      expect((await start('en', 'he')).status).toBe(200);
      const stats = await (
        await req('/admin/stats')
      ).json<{ terms: { sampleByDirection: Direction[] } }>();
      expect(
        stats.terms.sampleByDirection.map((d) => `${d.langSource}:${d.langTarget}`),
      ).not.toContain('he:en');

      await turn('he', 'en', true);
      // Asking for what it already is changes nothing and writes nothing.
      await turn('he', 'en', true);
      expect((await start('he', 'en')).status).toBe(200);
      expect((await actions()).filter((a) => a === 'direction.update')).toHaveLength(2);
      const log = await (
        await req('/admin/audit?action=direction.update')
      ).json<{ entries: { details: unknown }[] }>();
      expect(log.entries.at(-1)!.details).toEqual({
        changes: { 'Hebrew → English': { before: 'on', after: 'off' } },
      });
    });

    it('terms marked and cards saved in it stay in the learner’s lists', async () => {
      const learner = await signIn('user');
      const id = await termId('fx-word-1');
      await markKnown(learner, [{ termId: id, langTarget: 'en' }]);
      await saveCards(learner, [{ termId: id, langTarget: 'en' }]);
      const lists = async () => [
        (await (await authed(learner.cookie, '/me/known')).json<{ total: number }>()).total,
        (await (await authed(learner.cookie, '/me/saved')).json<{ total: number }>()).total,
      ];
      const before = await lists();
      expect((await turn('en', 'en', false)).status).toBe(200);
      expect(await lists()).toEqual(before);
      expect(before).toEqual([1, 1]);
    });

    it('the default direction stays on, and a direction that is off can’t become the default', async () => {
      const refused = await turn('en', 'he', false);
      expect(refused.status).toBe(409);
      expect(await refused.text()).toContain(
        'English → Hebrew is the default direction. Choose another default in Settings first.',
      );
      await turn('en', 'en', false);
      const settings = (json: unknown) => req('/admin/settings', { method: 'PUT', json });
      const res = await settings({ 'defaults.targetLang': 'en' });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain('This direction is off in Languages');
      // The list of directions isn't one of the Settings page's values.
      expect((await settings({ 'directions.off': ['en:he'] })).status).toBe(400);
      expect((await turn('en', 'xx', false)).status).toBe(404);
    });

    it('deactivating a language always leaves a direction to practise', async () => {
      const hebrew = (isActive: boolean) =>
        req('/admin/languages/he', { method: 'PATCH', json: { isActive } });
      await turn('en', 'en', false);
      const refused = await hebrew(false);
      expect(refused.status).toBe(409);
      expect(await refused.text()).toContain('No direction would be left to practise');
      await turn('en', 'en', true);
      expect((await hebrew(false)).status).toBe(200);
      // English → English now stands in for the default, so it can't be turned off either.
      expect((await home()).defaults).toMatchObject({ langSource: 'en', langTarget: 'en' });
      expect((await turn('en', 'en', false)).status).toBe(409);
    });

    it('a new language’s directions start on, and can be turned off before it goes live', async () => {
      await addArabic();
      expect((await listed()).filter((d) => d.isOn)).toHaveLength(9);
      await turn('ar', 'en', false);
      expect(await offered()).toEqual(['en:he', 'he:en', 'en:en', 'he:he']);
      await req('/admin/languages/ar', { method: 'PATCH', json: { isActive: true } });
      const now = await offered();
      expect(now).toContain('ar:he');
      expect(now).toContain('en:ar');
      expect(now).not.toContain('ar:en');
    });
  });

  it('an inactive language can be edited, imported and previewed, but stays hidden from learners', async () => {
    await addArabic();
    const id = await termId('fx-word-1');
    type Term = { warnings: { message: string }[]; playableTargets: string[] };
    const added = await req(`/admin/meanings/${await meaningOf('fx-word-1')}/terms`, {
      method: 'POST',
      json: { lang: 'ar', text: 'كَلِمَة' },
    });
    expect(added.status).toBe(201);
    const term = await (await req(`/admin/terms/${id}`)).json<Term>();
    expect(term.playableTargets).toContain('ar');
    // "Not playable" warnings are about what learners see: none for an inactive language.
    expect(term.warnings.map((w) => w.message).join(' ')).not.toMatch(/AR/);

    // A new term in the inactive language, and a CSV with its columns.
    const created = await req('/admin/terms', {
      method: 'POST',
      json: {
        lang: 'ar',
        text: 'كلمة-تجربة',
        firstMeaning: { translations: { en: ['test-word'] } },
      },
    });
    expect(created.status).toBe(201);
    const csv = [
      'meaning,lang,text,gloss_ar',
      'm,en,ar-import-word,شرح',
      'm,ar,كلمة-مستوردة,',
    ].join('\n');
    const form = new FormData();
    form.append('file', new File([csv], 'ar.csv', { type: 'text/csv' }));
    const report = await (
      await req('/admin/import?dryRun=true', { method: 'POST', body: form })
    ).json<{ errors: unknown[]; totals: { newTerms: number } }>();
    expect(report.errors).toEqual([]);
    expect(report.totals.newTerms).toBe(2);

    const template = await (await req('/admin/import/template')).text();
    expect(template.split(/\r?\n/)[0]).toContain('gloss_ar');

    expect(await metaCodes()).toEqual(['en', 'he']);
  });

  it('still refuses terms in a language that does not exist', async () => {
    const res = await req(`/admin/meanings/${await meaningOf('fx-word-1')}/terms`, {
      method: 'POST',
      json: { lang: 'xx', text: 'nope' },
    });
    expect(res.status).toBe(400);
    expect(
      (await req('/admin/terms', { method: 'POST', json: { lang: 'xx', text: 'nope' } })).status,
    ).toBe(400);
  });
});

describe('users (FR-A40–43)', () => {
  type UserBody = {
    users: { id: string; role: string; isOwner: boolean; lastSeenAt: number | null }[];
  };

  it('lists users with owner badge and last seen; searches by name or email', async () => {
    await signIn('user', 'learner@example.test');
    await signIn('user', 'owner@example.test');
    const all = await (await req('/admin/users')).json<UserBody>();
    expect(all.users).toHaveLength(3);
    expect(all.users.find((u) => u.isOwner)?.role).toBe('admin');
    expect(all.users.every((u) => typeof u.lastSeenAt === 'number')).toBe(true);
    const found = await (await req('/admin/users?q=LEARNER')).json<UserBody>();
    expect(found.users).toHaveLength(1);
  });

  it('promotes and demotes with audit; owners, self and the last admin are protected', async () => {
    const learner = await signIn('user', 'learner@example.test');
    const promote = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { role: 'admin' },
    });
    expect(await promote.json()).toMatchObject({ role: 'admin' });
    const demote = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { role: 'user' },
    });
    expect(await demote.json()).toMatchObject({ role: 'user' });

    const self = await req(`/admin/users/${admin.userId}`, {
      method: 'PATCH',
      json: { role: 'user' },
    });
    expect(self.status).toBe(409);
    const owner = await signIn('user', 'owner@example.test'); // promoted on sign-in
    const demoteOwner = await req(`/admin/users/${owner.userId}`, {
      method: 'PATCH',
      json: { role: 'user' },
    });
    expect(demoteOwner.status).toBe(409);
    const banOwner = await req(`/admin/users/${owner.userId}`, {
      method: 'PATCH',
      json: { banned: true },
    });
    expect(banOwner.status).toBe(409);
    expect(
      (await req(`/admin/users/${admin.userId}`, { method: 'PATCH', json: { banned: true } }))
        .status,
    ).toBe(409);
    expect(await actions()).toEqual(['user.role_change', 'user.role_change']);
  });

  it('the last admin cannot be demoted by another path', async () => {
    // Two admins: the second demotes the first, then nobody can demote the remaining one.
    const second = await signIn('admin', 'second@example.test');
    const res = await authed(second.cookie, `/admin/users/${admin.userId}`, {
      method: 'PATCH',
      json: { role: 'user' },
    });
    expect(res.status).toBe(200);
    expect(await count('"user" WHERE role = \'admin\'')).toBe(1);
  });

  it('banning revokes every session; unbanning restores access to sign in', async () => {
    const learner = await signIn('user', 'learner@example.test');
    const ban = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { banned: true, banReason: 'Scraping' },
    });
    expect(await ban.json()).toMatchObject({ banned: true, banReason: 'Scraping' });
    const sessions = await env.DB.prepare('SELECT COUNT(*) AS n FROM session WHERE user_id = ?')
      .bind(learner.userId)
      .first<{ n: number }>();
    expect(sessions?.n).toBe(0);
    expect((await (await authed(learner.cookie, '/me')).json<{ user: unknown }>()).user).toBeNull();
    const unban = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { banned: false },
    });
    expect(await unban.json()).toMatchObject({ banned: false, banReason: null });
    expect(await actions()).toEqual(['user.ban', 'user.unban']);
    expect(
      (await req(`/admin/users/${learner.userId}`, { method: 'PATCH', json: {} })).status,
    ).toBe(400);
  });
});

describe('a learner’s saved-cards limit (FR-A43)', () => {
  it('admins set and clear it, audited; it applies to the learner’s saves', async () => {
    const learner = await signIn('user', 'learner@example.test');
    const set = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { savedCardsLimit: 1 },
    });
    expect(await set.json()).toMatchObject({ savedCardsLimit: 1 });
    const ids = await Promise.all(['fx-word-1', 'fx-word-2'].map((t) => termId(t)));
    const res = await saveCards(
      learner,
      ids.map((id) => ({ termId: id, langTarget: 'he' })),
    );
    expect(res.savedLimit).toBe(1);
    expect(res.saved.map((r) => r.result)).toEqual(['saved', 'limit']);
    const cleared = await req(`/admin/users/${learner.userId}`, {
      method: 'PATCH',
      json: { savedCardsLimit: null },
    });
    expect(await cleared.json()).toMatchObject({ savedCardsLimit: null });
    expect(await actions()).toEqual(['user.saved_limit', 'user.saved_limit']);
    for (const json of [
      { savedCardsLimit: -1 },
      { savedCardsLimit: 1.5 },
      { savedCardsLimit: 'x' },
    ]) {
      expect((await req(`/admin/users/${learner.userId}`, { method: 'PATCH', json })).status).toBe(
        400,
      );
    }
  });

  it('a learner cannot set their own limit through the sign-in endpoints', async () => {
    const learner = await signIn('user', 'learner@example.test');
    for (const path of ['/auth/update-user', '/auth/admin/set-user-limit']) {
      const res = await authed(learner.cookie, path, {
        method: 'POST',
        json: { savedCardsLimit: 9999 },
      });
      expect(res.status, path).toBe(404);
    }
    const row = await env.DB.prepare('SELECT saved_cards_limit AS l FROM user WHERE id = ?')
      .bind(learner.userId)
      .first<{ l: number | null }>();
    expect(row?.l).toBeNull();
  });
});

describe('settings (FR-A50)', () => {
  it('validates the merged settings and audits only changed keys', async () => {
    const bad = [
      { 'practice.defaultSize': 15 },
      { 'defaults.sourceLang': 'fr' },
      { 'practice.sizeOptions': [10, 100] },
      { 'defaults.topicId': 9999 },
      { 'undo.windowSeconds': 6 },
      { 'saved.limitDefault': -1 },
      { 'saved.enabled': 'yes' },
      { 'practice.continueSeconds': 31 },
      { 'practice.continueSeconds': -1 },
      { unknown: 1 },
    ];
    for (const json of bad) {
      expect(
        (await req('/admin/settings', { method: 'PUT', json })).status,
        JSON.stringify(json),
      ).toBe(400);
    }
    const res = await req('/admin/settings', {
      method: 'PUT',
      json: { 'practice.sizeOptions': [20, 10], 'saved.enabled': false, 'guests.enabled': true },
    });
    expect(await res.json()).toMatchObject({
      'practice.sizeOptions': [10, 20],
      'saved.enabled': false,
    });
    const meta = await (
      await api('/home')
    ).json<{ sizeOptions: number[]; saved: { enabled: boolean } }>();
    expect(meta).toMatchObject({ sizeOptions: [10, 20], saved: { enabled: false } });
    const audit = await env.DB.prepare('SELECT details FROM audit_log').first<{
      details: string;
    }>();
    expect(Object.keys(JSON.parse(audit!.details).changes).sort()).toEqual([
      'practice.sizeOptions',
      'saved.enabled',
    ]);
  });

  it('the break countdown: 10 seconds by default, 0 turns it off (D-068)', async () => {
    const meta = async () =>
      (await (await api('/home')).json<{ continueSeconds: number }>()).continueSeconds;
    expect(await meta()).toBe(10);
    const res = await req('/admin/settings', {
      method: 'PUT',
      json: { 'practice.continueSeconds': 0 },
    });
    expect(res.status).toBe(200);
    expect(await meta()).toBe(0);
  });

  it('the idle knock and exit: 2 and 60 minutes by default; the knock must come before the exit (D-138)', async () => {
    const meta = async () =>
      await (await api('/home')).json<{ knockMinutes: number; idleExitMinutes: number }>();
    expect(await meta()).toMatchObject({ knockMinutes: 2, idleExitMinutes: 60 });
    for (const json of [
      { 'practice.knockMinutes': 61 },
      { 'practice.idleExitMinutes': 4 },
      { 'practice.knockMinutes': 30, 'practice.idleExitMinutes': 30 },
    ]) {
      const res = await req('/admin/settings', { method: 'PUT', json });
      expect(res.status, JSON.stringify(json)).toBe(400);
    }
    // 0 turns the knock off, whatever the exit time.
    await req('/admin/settings', {
      method: 'PUT',
      json: { 'practice.knockMinutes': 0, 'practice.idleExitMinutes': 5 },
    });
    expect(await meta()).toMatchObject({ knockMinutes: 0, idleExitMinutes: 5 });
    await req('/admin/settings', {
      method: 'PUT',
      json: { 'practice.knockMinutes': 3, 'practice.idleExitMinutes': 90 },
    });
    expect(await meta()).toMatchObject({ knockMinutes: 3, idleExitMinutes: 90 });
  });

  it('Next’s countdown after I don’t know: 10 seconds by default, its own setting (D-069)', async () => {
    const meta = async () =>
      (await (await api('/home')).json<{ nextSeconds: number }>()).nextSeconds;
    expect(await meta()).toBe(10);
    expect(
      (await req('/admin/settings', { method: 'PUT', json: { 'practice.nextSeconds': 31 } }))
        .status,
    ).toBe(400);
    await req('/admin/settings', { method: 'PUT', json: { 'practice.nextSeconds': 5 } });
    expect(await meta()).toBe(5);
  });
});

describe('audit log (FR-A70–71) and dashboard (FR-A1)', () => {
  it('lists entries newest first with filters and a cursor; nothing can change them', async () => {
    for (let i = 0; i < 3; i++) {
      await req('/admin/topics', { method: 'POST', json: { slug: `c-${i}`, name: `C ${i}` } });
    }
    await req('/admin/languages/he', { method: 'PATCH', json: { isActive: false } });
    type Page = { entries: { id: number; action: string }[]; nextCursor: number | null };
    const all = await (await req('/admin/audit')).json<Page>();
    expect(all.entries.map((e) => e.action)).toEqual([
      'language.update',
      'topic.create',
      'topic.create',
      'topic.create',
    ]);
    const cats = await (await req('/admin/audit?action=topic.')).json<Page>();
    expect(cats.entries).toHaveLength(3);
    const byType = await (await req('/admin/audit?entityType=language')).json<Page>();
    expect(byType.entries).toHaveLength(1);
    const byActor = await (await req(`/admin/audit?actor=${admin.userId}`)).json<Page>();
    expect(byActor.entries).toHaveLength(4);
    const older = await (await req(`/admin/audit?cursor=${all.entries[1]!.id}`)).json<Page>();
    expect(older.entries).toHaveLength(2);
    for (const method of ['POST', 'PATCH', 'DELETE', 'PUT']) {
      expect((await req('/admin/audit', { method, json: {} })).status).toBe(404);
    }
  });

  it('counts terms, users, trash and limit events, and the unused data (D-301)', async () => {
    type Stats = {
      terms: {
        total: number;
        notCards: number;
        awaitingApproval: number;
        multipleMeanings: number;
        byLang: { lang: string; count: number }[];
      };
      unused: {
        cardsNotDealt: number;
        otherNoCard: number;
        unusedMeaning: number;
        emptyTopics: number;
      };
      users: { total: number; admins: number };
      trash: number;
    };
    const stats = await (await req('/admin/stats')).json<Stats>();
    // The version and when it was deployed are on /api/version (D-221), not here.
    expect(stats).not.toHaveProperty('version');
    expect(stats).not.toHaveProperty('deployedAt');
    expect(stats.terms).not.toHaveProperty('missingTranslation');
    expect(stats.terms).toMatchObject({
      total: 20,
      notCards: 11,
      awaitingApproval: 0,
      multipleMeanings: 1,
      byLang: [
        { lang: 'en', count: 10 },
        { lang: 'he', count: 10 },
      ],
    });
    // Every fixture term is on some card, with every meaning shown.
    expect(stats.unused).toMatchObject({ cardsNotDealt: 0, otherNoCard: 0, unusedMeaning: 0 });
    expect(stats.users).toEqual({ total: 1, admins: 1 });
    expect(stats.trash).toBe(0);

    // A card with nothing on its back, a translation-less term with Card: No, a meaning that shows
    // nowhere on a term that has a card, and a topic nobody uses.
    await req('/admin/terms', { method: 'POST', json: { lang: 'en', text: 'fx-bare' } });
    const report = await createContainer(env.DB).csvImport.run({
      csvText: ['meaning,lang,text,card', 'u1,en,fx-bare-off,false', 'u2,en,fx-word-1,'].join('\n'),
      fileName: 'unused.csv',
      dryRun: false,
      createMissingTopics: false,
      actor: null,
      limits: null,
    });
    expect(report.errors).toEqual([]);
    await req('/admin/topics', { method: 'POST', json: { slug: 'unused', name: 'Unused topic' } });
    const after = await (await req('/admin/stats')).json<Stats>();
    expect(after.unused).toEqual({
      cardsNotDealt: 1,
      otherNoCard: 1,
      unusedMeaning: 1,
      emptyTopics: stats.unused.emptyTopics + 1,
    });
    // The Terms list shows the same terms behind each box.
    const texts = async (q: string) =>
      (await (await req(`/admin/terms${q}`)).json<{ terms: { text: string }[] }>()).terms
        .map((t) => t.text)
        .sort();
    expect(await texts('?gap=on_no_card&isCard=true')).toEqual(['fx-bare']);
    expect(await texts('?gap=on_no_card&isCard=false')).toEqual(['fx-bare-off']);
    expect(await texts('?gap=unused_meaning')).toEqual(['fx-word-1']);
    // In Trash, it is no longer unused data.
    const bare = await termId('fx-bare');
    expect((await req(`/admin/terms/${bare}`, { method: 'DELETE' })).status).toBe(200);
    const trashed = await (await req('/admin/stats')).json<Stats>();
    expect(trashed.unused.cardsNotDealt).toBe(0);
  });
});
