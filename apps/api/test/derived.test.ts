import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import { meaningOf, seedFixtures, signIn, termId, topicId } from './helpers';

/**
 * PRD §11.2, plan phase 3: the derived rows kept up to date change by change must equal a rebuild
 * from scratch: every stored card equals the card built on the spot, and the pool, counts, gaps,
 * search words and meaning counts match.
 */

const rows = async (query: string) => (await env.DB.prepare(query).all()).results;

async function derived() {
  return {
    cards: await rows('SELECT term_id, lang_target, card FROM term_cards ORDER BY 1, 2'),
    // The random keys differ on every rebuild: compare the rows without them.
    pool: await rows(
      'SELECT lang_source, lang_target, topic_id, sample, term_id FROM practice_pool ORDER BY 1, 2, 3, 4, 5',
    ),
    counts: await rows(
      'SELECT lang_source, lang_target, topic_id, sample, count FROM practice_counts WHERE count <> 0 ORDER BY 1, 2, 3, 4',
    ),
    gaps: await rows('SELECT kind, lang, term_id FROM term_gaps ORDER BY 1, 2, 3'),
    words: await rows('SELECT lang, word, term_id FROM term_search_words ORDER BY 1, 2, 3'),
    meaningCounts: await rows('SELECT id, meaning_count FROM terms ORDER BY 1'),
  };
}

async function expectConsistent(step: string) {
  const pending = await rows('SELECT term_id FROM term_derived_pending');
  expect(pending, `${step}: rebuilds left pending`).toEqual([]);
  const kept = await derived();
  // The stored counts always equal the pool they count.
  const fromPool = await rows(
    `SELECT lang_source, lang_target, topic_id, sample, COUNT(*) AS count FROM practice_pool
     GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`,
  );
  expect(kept.counts, `${step}: counts vs pool`).toEqual(fromPool);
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
          explanations: { en: 'Derived explanation' },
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
      { version: three.meanings[0]!.version, explanations: { en: 'Now explained', he: 'הסבר' } },
      actor,
    );
    await expectConsistent('edit explanations');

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
        'meaning,lang,text,card,explanation_he,hints',
        `${meaning},en,fx-word-1,,הסבר מיובא,Imported hint.`,
        `${meaning},he,מילה-מיובאת,true,,`,
        'n1,he,מילה-חדשה-לגמרי,true,הסבר,',
        'n1,en,fx-brand-new,false,,',
      ].join('\n'),
      fileName: 'derived.csv',
      dryRun: false,
      createMissingTopics: false,
      actor,
    });
    expect(report.errors).toEqual([]);
    await expectConsistent('CSV import into an existing meaning');

    await terms.trash(await termId('fx-word-6'), actor);
    await terms.purge(await termId('fx-word-6'), actor);
    await expectConsistent('purge');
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
});
