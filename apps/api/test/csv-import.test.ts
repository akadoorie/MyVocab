import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import { slugToName } from '../src/repositories/d1/import-writer';
import type { ImportInput } from '../src/services/csv-import-service';
import { signIn } from './helpers';

// Synthetic content only (PRD §14.2). One row per term in one meaning.
const HEADER =
  'meaning,lang,text,card,sample,topics,gloss_en,gloss_he,literal_he,hints,other_synonyms';
const ROWS = [
  'w1a,en,sample-word-1,true,,home,First meaning,,,Example one.,alpha|beta',
  'w1a,he,מילה-א,false,,,,,,,',
  'w1b,en,sample-word-1,,,,Second meaning,,,Example two.,',
  'w1b,he,מילה-ב,false,,,,,,,',
  'e1,en,sample-expression-1,false,,,,,,,',
  'e1,he,ביטוי-א,,,,,,,,',
  'h1,he,מילה-לדוגמה,true,,food,,פירוש,,,',
  'h1,en,sample,false,,,,,,,',
  'h1,en,example,false,,,,,,,',
];
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

const run = (over: Partial<ImportInput>) =>
  createContainer(env.DB).csvImport.run({
    csvText: csv(...ROWS),
    fileName: 'test.csv',
    dryRun: false,
    createMissingTopics: true,
    actor: null,
    ...over,
  });

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;

const termRow = (text: string) =>
  env.DB.prepare(
    `SELECT id, is_card, in_sample_set, literal, literal_same_as_translation, meaning_count, version
     FROM terms WHERE text = ?`,
  )
    .bind(text)
    .first<{
      id: string;
      is_card: number;
      in_sample_set: number;
      literal: string;
      literal_same_as_translation: string;
      meaning_count: number;
      version: number;
    }>();

describe('CsvImportService', () => {
  it('dry run reports totals and writes nothing', async () => {
    const report = await run({ dryRun: true });
    expect(report).toMatchObject({ dryRun: true, committed: false, errors: [] });
    expect(report.totals).toMatchObject({
      newTerms: 8,
      newMeanings: 4,
      newLinks: 9,
      newTopics: 2,
      newHints: 2,
    });
    expect(await count('terms')).toBe(0);
    expect(await count('audit_log')).toBe(0);
  });

  it('commit writes terms, meanings, links, topics and one audit entry, then the derived rows', async () => {
    const report = await run({});
    expect(report).toMatchObject({ committed: true, errors: [], batches: 1, skippedConcurrent: 0 });
    expect(await count('terms')).toBe(8);
    expect(await count('meanings')).toBe(4);
    expect(await count('term_meanings')).toBe(9);
    // home and food, plus "Expressions (except Idioms)" from migration 0007 and the built-in
    // "Other" from migration 0025.
    expect(await count('topics')).toBe(4);
    expect(await count('term_topics')).toBe(2);

    const word = await termRow('sample-word-1');
    expect(word).toMatchObject({ is_card: 1, meaning_count: 2, version: 1 });
    const glosses = await env.DB.prepare(
      `SELECT e.text FROM term_meanings tm JOIN meaning_glosses e ON e.meaning_id = tm.meaning_id
       WHERE tm.term_id = ? ORDER BY tm.position_in_term`,
    )
      .bind(word?.id)
      .all<{ text: string }>();
    expect(glosses.results.map((r) => r.text)).toEqual(['First meaning', 'Second meaning']);
    const lists = await env.DB.prepare(
      'SELECT hints, other_synonyms FROM term_meanings WHERE term_id = ? ORDER BY position_in_term',
    )
      .bind(word?.id)
      .all<{ hints: string; other_synonyms: string }>();
    expect(lists.results).toEqual([
      { hints: '["Example one."]', other_synonyms: '["alpha","beta"]' },
      { hints: '["Example two."]', other_synonyms: '[]' },
    ]);
    // An empty card cell means a card; `false` means not a card.
    expect((await termRow('ביטוי-א'))?.is_card).toBe(1);
    expect((await termRow('מילה-א'))?.is_card).toBe(0);
    expect((await termRow('sample-expression-1'))?.is_card).toBe(0);
    const home = await env.DB.prepare(`SELECT name FROM topics WHERE slug = 'home'`).first();
    expect(home).toEqual({ name: 'Home' });

    // The derived rows were rebuilt: the two cards have ready cards, nothing is left pending.
    expect(await count('term_derived_pending')).toBe(0);
    const cards = await env.DB.prepare(
      `SELECT t.text, c.lang_target FROM term_cards c JOIN terms t ON t.id = c.term_id`,
    ).all<{ text: string; lang_target: string }>();
    expect(cards.results).toEqual(
      expect.arrayContaining([
        { text: 'sample-word-1', lang_target: 'he' },
        { text: 'sample-word-1', lang_target: 'en' },
        { text: 'מילה-לדוגמה', lang_target: 'en' },
        { text: 'מילה-לדוגמה', lang_target: 'he' },
      ]),
    );

    const audit = await env.DB.prepare(`SELECT action, details FROM audit_log`).first<{
      action: string;
      details: string;
    }>();
    expect(audit?.action).toBe('csv.import');
    const details = JSON.parse(audit?.details ?? '{}');
    expect(details).toMatchObject({ fileName: 'test.csv', totals: { newTerms: 8 } });
    expect(details.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(details)).not.toContain('sample-word-1'); // never the file contents
  });

  it('re-importing the same file adds no terms and rewrites none (append-only)', async () => {
    await run({});
    const second = await run({});
    expect(second.errors).toEqual([]);
    expect(second.totals).toMatchObject({ newTerms: 0, newTopics: 0 });
    expect(await count('terms')).toBe(8);
    const v = await env.DB.prepare(`SELECT MAX(version) AS v FROM terms`).first<{ v: number }>();
    expect(v?.v).toBe(1); // unchanged terms are not rewritten
  });

  it('a meaning named by its UUID merges into it, adding only what is new', async () => {
    await run({});
    const meaningId = (
      await env.DB.prepare(
        `SELECT tm.meaning_id AS id FROM term_meanings tm JOIN terms t ON t.id = tm.term_id
         WHERE t.text = 'sample-word-1' AND tm.position_in_term = 1`,
      ).first<{ id: string }>()
    )?.id;
    const report = await run({
      csvText: csv(
        `${meaningId},en,sample-word-1,,,food|travel,Changed text is ignored,פירוש חדש,,Example three.,gamma`,
        `${meaningId},he,מילה-ג,false,,,,,,,`,
      ),
    });
    expect(report.errors).toEqual([]);
    expect(report.totals).toMatchObject({
      newTerms: 1,
      newMeanings: 0,
      newLinks: 1,
      newGlosses: 1,
      newHints: 1,
      newOtherSynonyms: 1,
      newTopics: 1,
    });
    const glosses = await env.DB.prepare(
      'SELECT lang, text FROM meaning_glosses WHERE meaning_id = ? ORDER BY lang',
    )
      .bind(meaningId)
      .all();
    // Existing glosses are never overwritten; the missing Hebrew one is added.
    expect(glosses.results).toEqual([
      { lang: 'en', text: 'First meaning' },
      { lang: 'he', text: 'פירוש חדש' },
    ]);
    const word = await termRow('sample-word-1');
    const link = await env.DB.prepare(
      'SELECT hints, other_synonyms FROM term_meanings WHERE term_id = ? AND meaning_id = ?',
    )
      .bind(word?.id, meaningId)
      .first();
    expect(link).toEqual({
      hints: '["Example one.","Example three."]',
      other_synonyms: '["alpha","beta","gamma"]',
    });
    const topics = await env.DB.prepare(
      `SELECT c.slug FROM term_topics tt JOIN topics c ON c.id = tt.topic_id WHERE tt.term_id = ? ORDER BY c.slug`,
    )
      .bind(word?.id)
      .all();
    expect(topics.results.map((r) => r.slug)).toEqual(['food', 'home', 'travel']);
    // The new translation shows on the card at once.
    const card = await env.DB.prepare(
      `SELECT card FROM term_cards WHERE term_id = ? AND lang_target = 'he'`,
    )
      .bind(word?.id)
      .first<{ card: string }>();
    expect(card?.card).toContain('מילה-ג');
  });

  it('imports the "(same)" literal marker as the flag, only with exactly one translation', async () => {
    const ok = await run({
      csvText: csv('x1,en,marker-expression,true,,,,,(same),,', 'x1,he,מקבילה,false,,,,,,,'),
    });
    expect(ok.errors).toEqual([]);
    const row = await termRow('marker-expression');
    expect(row).toMatchObject({ literal: '{}', literal_same_as_translation: '["he"]' });

    const two = await run({
      csvText: csv(
        'x2,en,marker-two,true,,,,,(same),,',
        'x2,he,מקבילה-א,false,,,,,,,',
        'x2,he,מקבילה-ב,false,,,,,,,',
      ),
    });
    expect(two.committed).toBe(false);
    expect(two.errors).toEqual([
      expect.objectContaining({
        column: 'literal_he',
        message: expect.stringMatching(/exactly one/),
      }),
    ]);
    const none = await run({ csvText: csv('x3,en,marker-none,true,,,Explained,,(same),,') });
    expect(none.errors).toEqual([
      expect.objectContaining({
        column: 'literal_he',
        message: expect.stringMatching(/needs a translation/),
      }),
    ]);
  });

  it('refuses to commit a file with errors and reports them with row and column', async () => {
    const report = await run({
      csvText: csv('ok,en,ok-word,true,,,,,,,', 'ok,en,bad,maybe,,,,,,,'),
    });
    expect(report.committed).toBe(false);
    expect(report.errors).toEqual([expect.objectContaining({ row: 3, column: 'card' })]);
    expect(await count('terms')).toBe(0);
  });

  it('reports unknown topics unless "create missing" is ticked', async () => {
    const report = await run({ createMissingTopics: false });
    expect(report.committed).toBe(false);
    expect(report.errors.map((e) => e.column)).toEqual(['topics', 'topics']);
  });

  it('stops at file-level errors', async () => {
    const report = await run({ csvText: 'meaning,lang\nm,en' });
    expect(report.errors).toEqual([
      expect.objectContaining({ message: 'Missing required column "text"' }),
    ]);
    expect(report.totals).toBeNull();
  });

  it('enforces the upload limits, and the seed path can disable them', async () => {
    const big = csv(
      ...Array.from({ length: 3 }, (_, i) => `m${i},en,word-${i},true,,,Explained,,,,`),
    );
    const limited = await run({ csvText: big, limits: { maxBytes: 10_000, maxRows: 2 } });
    expect(limited.errors[0]?.message).toMatch(/Too many rows/);
    const tooBig = await run({ csvText: big, limits: { maxBytes: 10, maxRows: 100 } });
    expect(tooBig.errors[0]?.message).toMatch(/larger than/);
    const seed = await run({ csvText: big, limits: null });
    expect(seed.committed).toBe(true);
  });

  it('skips a term update when the term changed while the import ran', async () => {
    await run({});
    const c = createContainer(env.DB);
    // Simulate a concurrent admin edit: the version moves on after the import read it.
    const writer = c.csvImport['deps'].writer;
    const original = writer.write.bind(writer);
    writer.write = async (...args: Parameters<typeof writer.write>) => {
      await env.DB.prepare(
        `UPDATE terms SET version = version + 1 WHERE text = 'sample-word-1'`,
      ).run();
      return original(...args);
    };
    const report = await c.csvImport.run({
      csvText: csv('n1,en,sample-word-1,,,,,,מילולי-חדש,,', 'n1,he,מילה-חדשה,false,,,,,,,'),
      fileName: 'x.csv',
      dryRun: false,
      createMissingTopics: true,
      actor: null,
    });
    expect(report).toMatchObject({ committed: true, skippedConcurrent: 1 });
    expect((await termRow('sample-word-1'))?.literal).not.toContain('מילולי-חדש');
  });
});

describe('the sample column (D-038)', () => {
  const sampleOf = async (text: string) => (await termRow(text))?.in_sample_set;
  const importRows = (rows: string) =>
    createContainer(env.DB).csvImport.run({
      csvText: `meaning,lang,text,card,gloss_en,sample\n${rows}`,
      fileName: 'sample.csv',
      dryRun: false,
      createMissingTopics: false,
      actor: null,
    });

  it('creates terms in or out of the set, then switches existing ones', async () => {
    await importRows(
      'a,en,fx-s-1,true,One,true\nb,en,fx-s-2,true,Two,\nc,en,fx-s-3,true,Three,true',
    );
    expect([await sampleOf('fx-s-1'), await sampleOf('fx-s-2'), await sampleOf('fx-s-3')]).toEqual([
      1, 0, 1,
    ]);
    const report = await importRows('a,en,fx-s-1,,,false\nb,en,fx-s-2,,,true\nc,en,fx-s-3,,,');
    expect(report.errors).toEqual([]);
    expect(report.totals?.sampleSetChanges).toBe(2);
    expect([await sampleOf('fx-s-1'), await sampleOf('fx-s-2'), await sampleOf('fx-s-3')]).toEqual([
      0, 1, 1,
    ]);
  });
});

describe('the awaiting column (D-297)', () => {
  const state = (text: string) =>
    env.DB.prepare(
      `SELECT t.id, t.awaiting_approval AS awaiting,
              (SELECT COUNT(*) FROM term_cards c WHERE c.term_id = t.id AND c.in_pool = 1) AS practised
       FROM terms t WHERE t.text = ?`,
    )
      .bind(text)
      .first<{ id: string; awaiting: number; practised: number }>();
  const importRows = (rows: string) =>
    createContainer(env.DB).csvImport.run({
      csvText: `meaning,lang,text,card,awaiting\n${rows}`,
      fileName: 'awaiting.csv',
      dryRun: false,
      createMissingTopics: false,
      actor: null,
    });

  it('creates new terms awaiting approval, outside practices until approved; an existing term is left as it is', async () => {
    await importRows('k,he,מילה-קיימת,false,');
    const report = await importRows(
      'a,en,fx-aw-1,true,true\na,he,מילה-קיימת,false,true\na,he,מילה-חדשה,false,true\nb,en,fx-aw-2,true,',
    );
    expect(report.errors).toEqual([]);
    expect(await state('fx-aw-1')).toMatchObject({ awaiting: 1, practised: 0 });
    expect(await state('מילה-חדשה')).toMatchObject({ awaiting: 1 });
    expect(await state('מילה-קיימת')).toMatchObject({ awaiting: 0 });
    expect(await state('fx-aw-2')).toMatchObject({ awaiting: 0 });

    const admin = await signIn('admin');
    const c = createContainer(env.DB);
    await c.admin.terms.approve((await state('fx-aw-1'))!.id, {
      userId: admin.userId,
      email: 'admin@example.test',
    });
    expect(await state('fx-aw-1')).toMatchObject({ awaiting: 0, practised: 1 });
    expect(await state('מילה-חדשה')).toMatchObject({ awaiting: 0 });
  });
});

describe('slugToName', () => {
  it('turns a slug into Title Case words', () => {
    expect(slugToName('electronics-devices')).toBe('Electronics Devices');
    expect(slugToName('home')).toBe('Home');
  });
});
