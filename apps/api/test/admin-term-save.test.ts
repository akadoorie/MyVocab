import { env } from 'cloudflare:test';
import type { AdminTerm, TermMeaningsBrief } from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { D1TermRepository } from '../src/repositories/d1/terms';
import {
  authed,
  count,
  markKnown,
  meaningOf,
  seedFixtures,
  signIn,
  termId,
  topicId,
} from './helpers';

/** PUT /api/admin/terms/:id: the term editor's one Save (D-242). */

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const getTerm = async (id: string) => (await req(`/admin/terms/${id}`)).json<AdminTerm>();
const save = (id: string, json: unknown) => req(`/admin/terms/${id}`, { method: 'PUT', json });
/** The body of a save that changes nothing: every meaning kept, in its order. */
const unchanged = (term: AdminTerm) => ({
  version: term.version,
  meanings: term.meanings.map((m) => ({ meaningId: m.meaningId, version: m.version })) as Record<
    string,
    unknown
  >[],
  removeMeanings: [] as string[],
});
const audits = async () =>
  (
    await env.DB.prepare('SELECT action, details FROM audit_log ORDER BY id').all<{
      action: string;
      details: string;
    }>()
  ).results.map((r) => ({ action: r.action, details: JSON.parse(r.details) }));
/** The content tables as they are, to show that a refused save wrote nothing. */
const content = async () => {
  const out: Record<string, unknown> = {};
  for (const table of ['terms', 'meanings', 'meaning_glosses', 'term_meanings', 'term_topics']) {
    out[table] = (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()).results;
  }
  return JSON.stringify(out);
};
const cardOf = async (id: string, target: string) => {
  const row = await env.DB.prepare(
    'SELECT card FROM term_cards WHERE term_id = ? AND lang_target = ?',
  )
    .bind(id, target)
    .first<{ card: string }>();
  return row?.card ?? null;
};

describe('PUT /api/admin/terms/:id (one Save)', () => {
  it('saves everything in one step: fields, topics, both meanings, a new one, and the order', async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const [a, b] = term.meanings;
    const nature = await topicId('nature');
    const res = await save(id, {
      version: term.version,
      text: 'fx-word-2 renamed',
      isCard: false,
      inSampleSet: false,
      topicIds: [nature],
      literal: { he: ['מילולי'] },
      meanings: [
        {
          meaningId: b!.meaningId,
          version: b!.version,
          glosses: { en: 'Second, edited', he: 'פירוש' },
          addTerms: [
            { lang: 'he', text: 'מילה-חדשה' },
            { lang: 'en', text: 'fx-word-5' },
          ],
          removeTerms: [b!.terms[0]!.termId],
        },
        { new: { translations: { he: ['מילה-1'] }, hints: ['New hint.'] } },
        {
          meaningId: a!.meaningId,
          version: a!.version,
          glosses: { en: null },
          hints: ['One.', 'Two.'],
          otherSynonyms: [],
        },
      ],
      removeMeanings: [],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = await res.json<AdminTerm>();
    expect(saved).toMatchObject({
      text: 'fx-word-2 renamed',
      isCard: false,
      inSampleSet: false,
      topicIds: [nature],
      literal: { he: ['מילולי'] },
      version: term.version + 1,
    });
    expect(saved.meanings).toHaveLength(3);
    expect(saved.meanings[0]).toMatchObject({
      meaningId: b!.meaningId,
      version: b!.version + 1,
      glosses: { en: 'Second, edited', he: 'פירוש' },
      terms: [
        expect.objectContaining({ termId: await termId('fx-word-5'), lang: 'en' }),
        expect.objectContaining({ lang: 'he', text: 'מילה-חדשה', isCard: false }),
      ],
    });
    expect(saved.meanings[1]).toMatchObject({
      hints: ['New hint.'],
      terms: [expect.objectContaining({ termId: await termId('מילה-1') })],
    });
    expect(saved.meanings[2]).toMatchObject({
      meaningId: a!.meaningId,
      glosses: {},
      hints: ['One.', 'Two.'],
      otherSynonyms: [],
    });
    // One entry in the audit log for the one save.
    const log = await audits();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      action: 'term.update',
      details: {
        changes: {
          text: { before: 'fx-word-2', after: 'fx-word-2 renamed' },
          isCard: { before: true, after: false },
        },
        createdTerms: [expect.objectContaining({ text: 'מילה-חדשה' })],
      },
    });
    expect(log[0]!.details.meaningOrder).toHaveLength(3);
  });

  it('rebuilds the cards of the other terms on a meaning it changes, and of the ones it leaves', async () => {
    const id = await termId('fx-word-2');
    const other = await termId('מילה-2א');
    await env.DB.prepare('UPDATE terms SET is_card = 1 WHERE id = ?').bind(other).run();
    const term = await getTerm(id);
    const body = unchanged(term);
    expect((await save(id, { ...body, text: 'fx-new-name', isCard: true })).status).toBe(200);
    expect(await cardOf(other, 'en')).toContain('fx-new-name');

    const renamed = await getTerm(id);
    const off = unchanged(renamed);
    const res = await save(id, {
      ...off,
      meanings: off.meanings.slice(1),
      removeMeanings: [renamed.meanings[0]!.meaningId],
    });
    expect(res.status).toBe(200);
    // The meaning stays with the other term, without this one.
    const left = await getTerm(other);
    expect(left.meanings).toHaveLength(1);
    expect(left.meanings[0]!.terms).toEqual([]);
    expect((await cardOf(other, 'en')) ?? '').not.toContain('fx-new-name');
  });

  it('takes a meaning off; one no other term uses is deleted with its glosses', async () => {
    const id = await termId('fx-word-4');
    const term = await getTerm(id);
    const meaningId = term.meanings[0]!.meaningId;
    const before = await count('meanings');
    const res = await save(id, {
      version: term.version,
      meanings: [{ new: { glosses: { en: 'A new sense' } } }],
      removeMeanings: [meaningId],
    });
    expect(res.status).toBe(200);
    expect((await res.json<AdminTerm>()).meanings).toHaveLength(1);
    expect(await count('meanings')).toBe(before);
    expect(
      await env.DB.prepare('SELECT 1 FROM meaning_glosses WHERE meaning_id = ?')
        .bind(meaningId)
        .first(),
    ).toBeNull();
  });

  it('joins a meaning another term has, with this term’s own lists in it', async () => {
    const id = await termId('fx-word-4');
    const join = await meaningOf('fx-word-5');
    const term = await getTerm(id);
    const body = unchanged(term);
    const res = await save(id, {
      ...body,
      meanings: [{ join, hints: ['Joined.'] }, ...body.meanings],
    });
    expect(res.status).toBe(200);
    const saved = await res.json<AdminTerm>();
    expect(saved.meanings.map((m) => m.meaningId)).toEqual([join, term.meanings[0]!.meaningId]);
    expect(saved.meanings[0]).toMatchObject({ glosses: { en: 'Gloss five' }, hints: ['Joined.'] });
    // Joining it twice is refused.
    const again = await save(id, {
      ...unchanged(saved),
      meanings: [...unchanged(saved).meanings, { join }],
    });
    expect(again.status).toBe(400);
  });

  it('"same as the translation" may come with the translation it needs, in one save', async () => {
    const id = await termId('fx-word-4');
    const term = await getTerm(id);
    const body = unchanged(term);
    expect((await save(id, { ...body, literalSameAsTranslation: ['he'] })).status).toBe(400);
    const meaning = { ...body.meanings[0], addTerms: [{ lang: 'he', text: 'מילה-4' }] };
    const res = await save(id, {
      ...body,
      literalSameAsTranslation: ['he'],
      meanings: [meaning],
    });
    expect(res.status).toBe(200);
    expect((await res.json<AdminTerm>()).literalSameAsTranslation).toEqual(['he']);
    // An unrelated change is not blocked by a second translation added since.
    const now = await getTerm(id);
    const more = unchanged(now);
    more.meanings[0]!.addTerms = [{ lang: 'he', text: 'מילה-4ב' }];
    expect((await save(id, more)).status).toBe(200);
    const last = await getTerm(id);
    expect((await save(id, { ...unchanged(last), inSampleSet: false })).status).toBe(200);
  });

  it('links an existing term, creates a missing one once, and skips the term itself', async () => {
    const id = await termId('fx-word-1');
    const term = await getTerm(id);
    const before = await count('terms');
    const body = unchanged(term);
    body.meanings[0]!.addTerms = [
      { lang: 'en', text: 'FX-word-1' }, // itself
      { lang: 'he', text: 'מילה-1' }, // on it already
      { lang: 'he', text: 'מילה-3' }, // exists
      { lang: 'he', text: 'מילה-כפולה' },
      { lang: 'he', text: ' ' },
    ];
    body.meanings.push({ new: { translations: { he: ['מילה-כפולה'] } } });
    const res = await save(id, body);
    expect(res.status, await res.clone().text()).toBe(200);
    const saved = await res.json<AdminTerm>();
    expect(saved.meanings[0]!.terms.map((t) => t.text)).toEqual(['מילה-1', 'מילה-3', 'מילה-כפולה']);
    expect(saved.meanings[1]!.terms.map((t) => t.text)).toEqual(['מילה-כפולה']);
    expect(await count('terms')).toBe(before + 1);
  });

  it('a term taken off and added again in one save simply stays', async () => {
    const id = await termId('fx-word-1');
    const term = await getTerm(id);
    const he = term.meanings[0]!.terms[0]!;
    const body = unchanged(term);
    Object.assign(body.meanings[0]!, {
      removeTerms: [he.termId],
      addTerms: [{ lang: 'he', text: he.text }],
    });
    const res = await save(id, body);
    expect(res.status).toBe(200);
    expect((await res.json<AdminTerm>()).meanings[0]!.terms).toEqual([he]);
  });

  it('changing nothing writes nothing', async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const before = await content();
    const res = await save(id, { ...unchanged(term), text: term.text, isCard: term.isCard });
    expect(res.status).toBe(200);
    expect(await content()).toBe(before);
    expect(await audits()).toEqual([]);
  });

  it('a term changed elsewhere, or a meaning edited elsewhere, gets 409 and writes nothing', async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const [a, b] = term.meanings;
    // Another tab edits the second meaning's gloss (its version goes up, the term's doesn't).
    await req(`/admin/meanings/${b!.meaningId}`, {
      method: 'PATCH',
      json: { version: b!.version, glosses: { en: 'Edited elsewhere' } },
    });
    const before = await content();
    const stale = {
      version: term.version,
      text: 'never-saved',
      meanings: [
        { meaningId: a!.meaningId, version: a!.version, glosses: { en: 'Never saved' } },
        { meaningId: b!.meaningId, version: b!.version, glosses: { en: 'Never saved' } },
      ],
      removeMeanings: [],
    };
    const res = await save(id, stale);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { details: { reason: 'stale' } } });
    expect(await content()).toBe(before);

    // The same edit, with the second meaning left alone, is fine.
    const ok = await save(id, {
      ...stale,
      meanings: [stale.meanings[0], { meaningId: b!.meaningId, version: b!.version + 1 }],
    });
    expect(ok.status).toBe(200);
    // And now the term's own version is an old one.
    expect((await save(id, stale)).status).toBe(409);
  });

  it('a change that lands between the check and the write rolls the whole save back', async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const [a, b] = term.meanings;
    const run = D1TermRepository.prototype.run;
    // Just before the batch, the second meaning gets another version.
    D1TermRepository.prototype.run = async function (statements) {
      D1TermRepository.prototype.run = run;
      await env.DB.prepare('UPDATE meanings SET version = version + 1 WHERE id = ?')
        .bind(b!.meaningId)
        .run();
      return run.call(this, statements);
    };
    try {
      const res = await save(id, {
        version: term.version,
        text: 'never-saved',
        topicIds: [],
        meanings: [
          { meaningId: a!.meaningId, version: a!.version, hints: ['Never saved'] },
          {
            meaningId: b!.meaningId,
            version: b!.version,
            addTerms: [{ lang: 'he', text: 'אף פעם' }],
          },
          { new: { glosses: { en: 'Never saved' } } },
        ],
        removeMeanings: [],
      });
      expect(res.status).toBe(409);
    } finally {
      D1TermRepository.prototype.run = run;
    }
    const after = await getTerm(id);
    expect({ ...after, meanings: after.meanings.map((m) => ({ ...m, version: 0 })) }).toEqual({
      ...term,
      meanings: term.meanings.map((m) => ({ ...m, version: 0 })),
    });
    expect(await audits()).toEqual([]);
    expect(
      await env.DB.prepare('SELECT 1 FROM terms WHERE text = ?').bind('אף פעם').first(),
    ).toBeNull();
    // Its cards are still there.
    expect(await cardOf(id, 'he')).not.toBeNull();
  });

  it('a term that joined a meaning meanwhile stays on it', async () => {
    const id = await termId('fx-word-1');
    const term = await getTerm(id);
    const four = await termId('fx-word-4');
    // Joining raises the joining term's version, not the meaning's.
    await req(`/admin/terms/${four}/meanings`, {
      method: 'POST',
      json: { meaningId: term.meanings[0]!.meaningId },
    });
    const body = unchanged(term);
    body.meanings[0]!.addTerms = [{ lang: 'he', text: 'מילה-1ב' }];
    const res = await save(id, body);
    expect(res.status).toBe(200);
    expect((await res.json<AdminTerm>()).meanings[0]!.terms.map((t) => t.text)).toEqual([
      'fx-word-4',
      'מילה-1',
      'מילה-1ב',
    ]);
  });

  it('a meaning the term got elsewhere is not dropped: 409', async () => {
    const id = await termId('fx-word-4');
    const term = await getTerm(id);
    // From another term's page: fx-word-4 is added to its meaning (fx-word-4's version stays).
    await req(`/admin/meanings/${await meaningOf('fx-word-5')}/terms`, {
      method: 'POST',
      json: { lang: 'en', text: 'fx-word-4' },
    });
    expect((await save(id, { ...unchanged(term), isCard: false })).status).toBe(409);
    expect((await getTerm(id)).meanings).toHaveLength(2);
  });

  it('refuses what breaks a rule, says where, and saves nothing', async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const before = await content();
    const body = unchanged(term);
    const refused = async (json: unknown, path: string) => {
      const res = await save(id, json);
      expect(res.status, path).toBe(400);
      const { error } = await res.json<{ error: { details: { path: string }[] } }>();
      expect(error.details.map((d) => d.path)).toContain(path);
    };
    await refused({ ...body, text: ' ' }, 'text');
    await refused(
      { ...body, meanings: [body.meanings[0], { ...body.meanings[1], hints: ['**open'] }] },
      'meanings[1].hints[0]',
    );
    await refused(
      {
        ...body,
        meanings: [{ ...body.meanings[0], glosses: { en: 'x'.repeat(501) } }, body.meanings[1]],
      },
      'meanings[0].glosses.en',
    );
    // Only hints: no card could show it.
    await refused(
      { ...body, meanings: [...body.meanings, { new: { hints: ['h'] } }] },
      'meanings[2]',
    );
    await refused(
      {
        ...body,
        meanings: [...body.meanings, { new: { translations: { he: ['x'.repeat(201)] } } }],
      },
      'meanings[2].terms.he',
    );
    await refused(
      {
        ...body,
        meanings: [
          ...body.meanings,
          ...Array.from({ length: 9 }, (_, i) => ({ new: { glosses: { en: `Sense ${i}` } } })),
        ],
      },
      'meanings',
    );
    await refused(
      {
        ...body,
        meanings: [
          {
            ...body.meanings[0],
            addTerms: Array.from({ length: 10 }, (_, i) => ({ lang: 'he', text: `מילה-רבה-${i}` })),
          },
          body.meanings[1],
        ],
      },
      'meanings[0].terms.he',
    );
    // A name another term has.
    const dup = await save(id, { ...body, text: 'fx-word-3' });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({
      error: { details: { reason: 'duplicate', termId: await termId('fx-word-3') } },
    });
    expect((await save(id, { ...body, lang: 'he' })).status).toBe(400);
    expect(await content()).toBe(before);
    expect(await audits()).toEqual([]);
  });

  it('known words stay known', async () => {
    const id = await termId('fx-word-2');
    const learner = await signIn('user');
    await markKnown(learner, [{ termId: id, langTarget: 'he' }]);
    const before = await count('user_known_terms');
    expect(before).toBeGreaterThan(0);
    const term = await getTerm(id);
    const body = unchanged(term);
    expect(
      (
        await save(id, {
          ...body,
          text: 'fx-renamed',
          meanings: [...body.meanings].reverse(),
        })
      ).status,
    ).toBe(200);
    expect(await count('user_known_terms')).toBe(before);
  });
});

describe('GET /api/admin/terms/lookup', () => {
  it('gives the term and the other terms on its meanings, so a joined meaning can be drawn', async () => {
    const res = await req(`/admin/terms/lookup?lang=en&text=${encodeURIComponent('FX-word-5')}`);
    const { term } = await res.json<{ term: TermMeaningsBrief }>();
    expect(term).toEqual({
      termId: await termId('fx-word-5'),
      lang: 'en',
      text: 'fx-word-5',
      isCard: true,
      awaitingApproval: false,
      meanings: [
        {
          meaningId: await meaningOf('fx-word-5'),
          glosses: { en: 'Gloss five' },
          terms: [
            {
              termId: await termId('מילה-5'),
              lang: 'he',
              text: 'מילה-5',
              isCard: false,
              awaitingApproval: false,
            },
          ],
        },
      ],
    });
  });
});

/** What a removal deletes is in the audit, and so is a gloss's old text (D-287). */
describe('the audit keeps what is deleted', () => {
  const withHint = async (term: string, meaning: string) => {
    const [t, m] = [await termId(term), await meaningOf(meaning)];
    await env.DB.prepare(
      `UPDATE term_meanings SET hints = '["רמז."]', other_synonyms = '["קרובה"]'
       WHERE term_id = ? AND meaning_id = ?`,
    )
      .bind(t, m)
      .run();
    return t;
  };

  it('the editor gets the other terms’ own lists; Save keeps a removed one’s and old glosses', async () => {
    const he = await withHint('מילה-1', 'fx-word-1');
    const id = await termId('fx-word-1');
    const term = await getTerm(id);
    const m = term.meanings[0]!;
    expect(m.terms).toEqual([
      expect.objectContaining({ termId: he, hints: ['רמז.'], otherSynonyms: ['קרובה'] }),
    ]);
    const res = await save(id, {
      ...unchanged(term),
      meanings: [
        {
          meaningId: m.meaningId,
          version: m.version,
          glosses: { en: 'Gloss one, edited', he: 'פירוש' },
          removeTerms: [he],
        },
      ],
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const [entry] = (await audits()).filter((a) => a.action === 'term.update');
    expect(entry!.details.meanings[0].changes).toMatchObject({
      glosses: {
        en: { before: 'Gloss one', after: 'Gloss one, edited' },
        he: { before: null, after: 'פירוש' },
      },
      removedTerms: [
        { termId: he, lang: 'he', text: 'מילה-1', hints: ['רמז.'], otherSynonyms: ['קרובה'] },
      ],
    });
  });

  it("a meaning taken off the term keeps the term's own lists in the audit", async () => {
    const id = await termId('fx-word-2');
    const term = await getTerm(id);
    const [a] = term.meanings;
    const body = unchanged(term);
    const res = await save(id, {
      ...body,
      meanings: body.meanings.slice(1),
      removeMeanings: [a!.meaningId],
    });
    expect(res.status).toBe(200);
    const [entry] = (await audits()).filter((x) => x.action === 'term.update');
    expect(entry!.details.removedMeanings).toEqual([
      { meaningId: a!.meaningId, hints: [], otherSynonyms: ['syn-a'] },
    ]);
  });

  it('the single-change routes keep them too', async () => {
    const he = await withHint('מילה-1', 'fx-word-1');
    const meaningId = await meaningOf('fx-word-1');
    const { version } = (await getTerm(await termId('fx-word-1'))).meanings[0]!;
    expect(
      (
        await req(`/admin/meanings/${meaningId}`, {
          method: 'PATCH',
          json: { version, glosses: { en: null } },
        })
      ).status,
    ).toBe(200);
    expect(
      (await req(`/admin/meanings/${meaningId}/terms/${he}`, { method: 'DELETE' })).status,
    ).toBe(200);
    const id = await termId('fx-word-2');
    const m2a = (await getTerm(id)).meanings[0]!.meaningId;
    expect((await req(`/admin/terms/${id}/meanings/${m2a}`, { method: 'DELETE' })).status).toBe(
      200,
    );
    const log = await audits();
    expect(log.find((a) => a.action === 'meaning.update')!.details).toEqual({
      glosses: { en: { before: 'Gloss one', after: null } },
    });
    expect(log.find((a) => a.action === 'meaning.remove_term')!.details).toEqual({
      termId: he,
      hints: ['רמז.'],
      otherSynonyms: ['קרובה'],
    });
    expect(log.find((a) => a.action === 'meaning.unlink')!.details).toEqual({
      meaningId: m2a,
      hints: [],
      otherSynonyms: ['syn-a'],
    });
  });
});
