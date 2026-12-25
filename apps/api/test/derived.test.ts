import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import { runBatch } from '../src/db/batch';
import { removeDerived } from '../src/services/derived-data-service';
import { meaningOf, seedFixtures, signIn, termId, topicId } from './helpers';

/**
 * PRD §11.2, plan phase 3: the derived rows kept up to date change by change must equal a rebuild
 * from scratch: every stored card equals the card built on the spot, and the pool, counts, search
 * words and each term's derived columns (meaning count, "Unused data", D-301) match.
 */

const rows = async (query: string) => (await env.DB.prepare(query).all()).results;

async function derived() {
  return {
    cards: await rows(
      'SELECT term_id, lang_target, card, lang_source, in_pool, sample FROM term_cards ORDER BY 1, 2',
    ),
    // The random keys differ on every rebuild: compare the rows without them.
    pool: await rows(
      'SELECT lang_source, lang_target, topic_id, sample, term_id FROM practice_pool ORDER BY 1, 2, 3, 4, 5',
    ),
    counts: await rows(
      'SELECT lang_source, lang_target, topic_id, sample, count FROM practice_counts WHERE count <> 0 ORDER BY 1, 2, 3, 4',
    ),
    words: await rows('SELECT lang, word, term_id FROM term_search_words ORDER BY 1, 2, 3'),
    facts: await rows(
      'SELECT id, meaning_count, on_no_card, unused_meanings FROM terms ORDER BY 1',
    ),
  };
}

/** The fill of migration 0026_unused_data.sql, as a SELECT. */
const UNUSED_BY_SQL = `
  SELECT t.id,
    NOT EXISTS (SELECT 1 FROM term_cards AS c WHERE c.term_id = t.id) AS on_no_card,
    (SELECT COUNT(*) FROM term_meanings AS tm
     WHERE tm.term_id = t.id
       AND NOT EXISTS (SELECT 1 FROM meaning_glosses AS g WHERE g.meaning_id = tm.meaning_id)
       AND NOT EXISTS (
         SELECT 1 FROM term_meanings AS o
         JOIN terms AS x ON x.id = o.term_id AND x.deleted_at IS NULL
         WHERE o.meaning_id = tm.meaning_id AND x.lang <> t.lang)) AS unused_meanings
  FROM terms AS t ORDER BY 1`;

async function expectConsistent(step: string) {
  const pending = await rows('SELECT term_id FROM term_derived_pending');
  expect(pending, `${step}: rebuilds left pending`).toEqual([]);
  const kept = await derived();
  // The stored counts always equal what a practice can deal (D-296): "All topics" and the sample
  // set from the ready cards, each topic from the pool, which holds nothing else.
  const fromPool = await rows(
    `SELECT lang_source, lang_target, topic_id, sample, COUNT(*) AS count FROM (
       SELECT lang_source, lang_target, 0 AS topic_id, 0 AS sample FROM term_cards WHERE in_pool = 1
       UNION ALL
       SELECT lang_source, lang_target, 0, 1 FROM term_cards WHERE in_pool = 1 AND sample = 1
       UNION ALL
       SELECT lang_source, lang_target, topic_id, sample FROM practice_pool)
     GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`,
  );
  expect(kept.counts, `${step}: counts vs pool`).toEqual(fromPool);
  expect(
    await rows('SELECT term_id FROM practice_pool WHERE topic_id = 0 OR sample <> 0'),
    `${step}: the pool holds only topics`,
  ).toEqual([]);
  // Migration 0026 fills the "Unused data" columns in SQL: the same rule as the rebuild (D-301).
  expect(
    await rows(UNUSED_BY_SQL),
    `${step}: "Unused data" columns vs the migration's SQL`,
  ).toEqual(await rows('SELECT id, on_no_card, unused_meanings FROM terms ORDER BY 1'));
  await createContainer(env.DB).derived.rebuildAll();
  const rebuilt = await derived();
  for (const key of Object.keys(kept) as (keyof typeof kept)[]) {
    expect(kept[key], `${step}: ${key}`).toEqual(rebuilt[key]);
  }
}

beforeEach(seedFixtures);

describe('derived data consistency', () => {
  it('stays equal to a full rebuild through every kind of change', async () => {
    const admin = await signIn('admin');
    const actor = { userId: admin.userId, email: 'admin@example.test' };
    const c = createContainer(env.DB);
    const terms = c.admin.terms;
    await expectConsistent('seed');

    const created = await terms.create(
      {
        lang: 'en',
        text: 'fx-derived',
        isCard: true,
        inSampleSet: true,
        topicIds: [await topicId('home')],
        firstMeaning: {
          glosses: { en: 'Derived gloss' },
          translations: { he: ['מילה-1', 'מילה-נגזרת'] },
          hints: ['A hint.'],
        },
      },
      actor,
    );
    await expectConsistent('create with a shared translation');

    await terms.addMeaningTerm(await meaningOf('fx-word-4'), { lang: 'he', text: 'מילה-4' }, actor);
    await expectConsistent('add a translation');

    const three = await terms.get(await termId('fx-word-3'));
    await terms.patchMeaning(
      three.meanings[0]!.meaningId,
      { version: three.meanings[0]!.version, glosses: { en: 'Now explained', he: 'פירוש' } },
      actor,
    );
    await expectConsistent('edit glosses');

    const one = await terms.get(await termId('מילה-1'));
    await terms.update(one.termId, { version: one.version, text: 'מילה-אחת', isCard: true }, actor);
    await expectConsistent('rename a shared translation and make it a card');

    await terms.patchTermMeaning(
      created.termId,
      created.meanings[0]!.meaningId,
      {
        version: (await terms.get(created.termId)).version,
        hints: ['Another hint.'],
        otherSynonyms: ['alt'],
      },
      actor,
    );
    await expectConsistent('edit hints and other synonyms');

    await terms.removeMeaningTerm(created.meanings[0]!.meaningId, await termId('מילה-אחת'), actor);
    await expectConsistent('unlink a translation');

    const second = await terms.addMeaning(created.termId, await meaningOf('fx-word-5'), actor);
    await terms.orderMeanings(
      created.termId,
      [...second.meanings].reverse().map((m) => m.meaningId),
      actor,
    );
    await expectConsistent('join and order meanings');

    await terms.removeMeaning(created.termId, await meaningOf('fx-word-5'), actor);
    await expectConsistent('take a meaning off');

    const two = await termId('fx-word-2');
    await terms.trash(two, actor);
    await expectConsistent('trash');
    await terms.restore(two, actor);
    await expectConsistent('restore');

    await terms.bulkTopics(
      [await termId('fx-word-1'), await termId('fx-word-6'), created.termId],
      { add: await topicId('nature') },
      actor,
    );
    await expectConsistent('bulk add a topic');

    await env.DB.prepare(
      `UPDATE terms SET awaiting_approval = 1 WHERE text IN ('fx-word-7', 'מילה-7')`,
    ).run();
    await c.derived.rebuildAll();
    await terms.approve(await termId('fx-word-7'), actor);
    await expectConsistent('approve');

    const meaning = await meaningOf('fx-word-1');
    const report = await c.csvImport.run({
      csvText: [
        'meaning,lang,text,card,gloss_he,hints',
        `${meaning},en,fx-word-1,,פירוש מיובא,Imported hint.`,
        `${meaning},he,מילה-מיובאת,true,,`,
        'n1,he,מילה-חדשה-לגמרי,true,פירוש,',
        'n1,en,fx-brand-new,false,,',
      ].join('\n'),
      fileName: 'derived.csv',
      dryRun: false,
      createMissingTopics: false,
      actor,
    });
    expect(report.errors).toEqual([]);
    await expectConsistent('CSV import into an existing meaning');

    // "Unused data" (D-301): a term on no card, and a card's meaning that shows nowhere.
    const unused = await c.csvImport.run({
      csvText: [
        'meaning,lang,text,card',
        'u1,en,fx-orphan,true',
        'u2,en,fx-word-1,',
        'u3,en,fx-syn-a,false',
        'u3,en,fx-syn-b,false',
      ].join('\n'),
      fileName: 'unused.csv',
      dryRun: false,
      createMissingTopics: false,
      actor,
    });
    expect(unused.errors).toEqual([]);
    expect(
      await rows(
        "SELECT text, on_no_card, unused_meanings FROM terms WHERE text IN ('fx-orphan', 'fx-word-1', 'fx-syn-a') ORDER BY 1",
      ),
    ).toEqual([
      { text: 'fx-orphan', on_no_card: 1, unused_meanings: 1 },
      { text: 'fx-syn-a', on_no_card: 1, unused_meanings: 1 },
      { text: 'fx-word-1', on_no_card: 0, unused_meanings: 1 },
    ]);
    await expectConsistent('terms and meanings on no card');

    await terms.trash(await termId('fx-word-6'), actor);
    await terms.purge(await termId('fx-word-6'), actor);
    await expectConsistent('purge');
  });

  it('stores cards without their ID and empty values, and serves them whole (D-296)', async () => {
    const stored = (await rows('SELECT term_id, card FROM term_cards')) as {
      term_id: string;
      card: string;
    }[];
    expect(stored.length).toBeGreaterThan(5);
    for (const { card } of stored) {
      expect(card).not.toMatch(/"termId"|\[\]|false|null|\{\}(?!\])/);
    }
    // Served whole: every field is back, the ID included.
    const learner = await signIn();
    const practice = await createContainer(env.DB, {
      TURNSTILE_SECRET_KEY: 'x',
      turnstileHostname: null,
      ownerEmails: new Set(),
      PRACTICE_TOKEN_SECRET: env.PRACTICE_TOKEN_SECRET,
      PUBLIC_CACHE_SECONDS: 0,
    }).practices.start(
      { langSource: 'en', langTarget: 'he', size: 10, selection: { kind: 'all' } },
      { kind: 'learner', userId: learner.userId, isAdmin: false },
    );
    expect(practice.cards.length).toBeGreaterThan(0);
    for (const card of practice.cards) {
      expect(card).toMatchObject({
        termId: expect.any(String),
        multipleMeanings: expect.any(Boolean),
        back: { literal: expect.any(Array), literalSameAsTranslation: expect.any(Boolean) },
      });
    }
  });

  it('notices a stale card or a wrong count (the check itself works)', async () => {
    await env.DB.prepare(
      `UPDATE term_cards SET card = '{}' WHERE rowid = (SELECT MIN(rowid) FROM term_cards)`,
    ).run();
    await expect(expectConsistent('stale card')).rejects.toThrow(/cards/);
    await env.DB.prepare(
      `UPDATE practice_counts SET count = count + 1 WHERE topic_id = 0 AND sample = 0`,
    ).run();
    await expect(expectConsistent('wrong count')).rejects.toThrow(/counts vs pool/);
  });

  it("takes a term out of the counts reading only that term's rows, however many counts there are", async () => {
    // Many more counts than the fixtures make (live has one per direction and topic).
    await env.DB.batch(
      Array.from({ length: 200 }, (_, i) =>
        env.DB.prepare(`INSERT INTO practice_counts VALUES ('xx', 'yy', ?, 0, 5)`).bind(1000 + i),
      ),
    );
    // A term in a topic's pool, so both updates have something to take away.
    const term = (await env.DB.prepare(
      'SELECT term_id FROM practice_pool ORDER BY term_id LIMIT 1',
    ).first<string>('term_id'))!;
    // The two count updates come first. Checking every count against the term read each of the
    // 200 and more; finding the term's own rows first reads a few dozen.
    const [pool, cards] = await runBatch(env.DB, removeDerived([term]).slice(0, 2));
    expect(pool!.meta.rows_read).toBeLessThan(50);
    expect(cards!.meta.rows_read).toBeLessThan(50);
    expect(pool!.meta.changes + cards!.meta.changes).toBeGreaterThan(1);
  });
});

describe('migration 0027 (the pool rows from before D-296)', () => {
  it('deletes the "All topics" and sample-set pool rows; the topic rows and the counts stay', async () => {
    const kept = await derived();
    // What the code before D-296 wrote beside each topic's rows: the same cards under topic 0, and
    // again as the sample set.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO practice_pool (lang_source, lang_target, topic_id, sample, rand_key, term_id)
         SELECT lang_source, lang_target, 0, 0, rand_key, term_id FROM term_cards WHERE in_pool = 1`,
      ),
      env.DB.prepare(
        `INSERT INTO practice_pool (lang_source, lang_target, topic_id, sample, rand_key, term_id)
         SELECT lang_source, lang_target, 0, 1, rand_key, term_id FROM term_cards
         WHERE in_pool = 1 AND sample = 1`,
      ),
    ]);
    expect((await derived()).pool.length).toBeGreaterThan(kept.pool.length);
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0027_'))!;
    for (const query of migration.queries) await env.DB.prepare(query).run();
    expect(await derived()).toEqual(kept);
    await expectConsistent('after migration 0027');
  });
});
