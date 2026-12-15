import { env } from 'cloudflare:test';
import {
  CARD_FLAGS_MAX,
  type AdminCardResponse,
  type AdminTerm,
  type CardFlag,
} from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { authed, count, seedFixtures, signIn, termId } from './helpers';

/** Cards to fix (D-281): flagged from a practice (✎ → Flag for later), fixed later. */

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const flag = (id: string, target: string, json: unknown = {}) =>
  req(`/admin/card-flags/${id}/${target}`, { method: 'PUT', json });
const unflag = (id: string, target: string) =>
  req(`/admin/card-flags/${id}/${target}`, { method: 'DELETE' });
const list = async () => {
  const res = await req('/admin/card-flags');
  expect(res.status).toBe(200);
  return (await res.json<{ cardFlags: CardFlag[] }>()).cardFlags;
};
const audit = async () =>
  (
    await env.DB.prepare(
      "SELECT action, entity_id, details FROM audit_log WHERE entity_type = 'cardFlag' ORDER BY id",
    ).all<{ action: string; entity_id: string; details: string }>()
  ).results.map((r) => ({ ...r, details: JSON.parse(r.details) }));
const cardOf = async (id: string, target: string) => {
  const res = await req(`/admin/terms/${id}/card?langTarget=${target}`);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json<AdminCardResponse>()).card;
};

describe('card flags', () => {
  it('flags, lists newest first, changes the note in place and removes, each audited', async () => {
    const one = await termId('fx-word-1');
    const he = await termId('מילה-א');
    const first = await flag(one, 'he', { note: '  typo in the hint  ' });
    expect(first.status).toBe(200);
    expect(await first.json<CardFlag>()).toMatchObject({
      termId: one,
      lang: 'en',
      dir: 'ltr',
      text: 'fx-word-1',
      langTarget: 'he',
      note: 'typo in the hint',
    });
    expect((await (await flag(he, 'en')).json<CardFlag>()).note).toBeNull();
    expect((await list()).map((f) => f.termId)).toEqual([he, one]);

    // A new note on a flagged card keeps its place.
    expect((await (await flag(one, 'he', { note: 'gloss too' })).json<CardFlag>()).note).toBe(
      'gloss too',
    );
    expect((await list()).map((f) => [f.termId, f.note])).toEqual([
      [he, null],
      [one, 'gloss too'],
    ]);

    expect((await unflag(one, 'he')).status).toBe(200);
    expect((await list()).map((f) => f.termId)).toEqual([he]);
    expect((await unflag(one, 'he')).status).toBe(404);

    expect(await audit()).toEqual([
      {
        action: 'cardFlag.create',
        entity_id: one,
        details: { langTarget: 'he', after: { note: 'typo in the hint' } },
      },
      {
        action: 'cardFlag.create',
        entity_id: he,
        details: { langTarget: 'en', after: { note: null } },
      },
      {
        action: 'cardFlag.update',
        entity_id: one,
        details: {
          langTarget: 'he',
          before: { note: 'typo in the hint' },
          after: { note: 'gloss too' },
        },
      },
      {
        action: 'cardFlag.delete',
        entity_id: one,
        details: { langTarget: 'he', before: { note: 'gloss too' } },
      },
    ]);
  });

  it('checks the card and the note', async () => {
    const one = await termId('fx-word-1');
    // The term's own language is no direction; an unknown language; no such term; a long note.
    expect((await flag(one, 'en')).status).toBe(400);
    expect((await flag(one, 'xx')).status).toBe(400);
    expect((await flag('00000000-0000-4000-8000-000000000009', 'he')).status).toBe(404);
    expect((await flag(one, 'he', { note: 'n'.repeat(301) })).status).toBe(400);
    expect((await flag(one, 'he', { note: 'x', extra: 1 })).status).toBe(400);
    expect((await req(`/admin/card-flags/not-a-uuid/he`, { method: 'PUT', json: {} })).status).toBe(
      400,
    );
    expect(await count('card_flags')).toBe(0);
  });

  it(`refuses a new flag when ${CARD_FLAGS_MAX} are kept, but not a new note`, async () => {
    const one = await termId('fx-word-1');
    expect((await flag(one, 'he', { note: 'first' })).status).toBe(200);
    // Fill the list with flags on placeholder terms.
    const ids = Array.from(
      { length: CARD_FLAGS_MAX - 1 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    for (let i = 0; i < ids.length; i += 50) {
      const part = ids.slice(i, i + 50);
      await env.DB.prepare(
        `INSERT INTO terms (id, lang, text, normalized_text, letters_text, created_at, updated_at)
         VALUES ${part.map((id, j) => `('${id}', 'en', 'fx-f-${i + j}', 'fx-f-${i + j}', 'fx-f-${i + j}', 1, 1)`).join(',')}`,
      ).run();
      await env.DB.prepare(
        `INSERT INTO card_flags (term_id, lang_target, created_at)
         VALUES ${part.map((id) => `('${id}', 'he', 1)`).join(',')}`,
      ).run();
    }
    const full = await flag(await termId('fx-word-3'), 'he');
    expect(full.status).toBe(409);
    expect((await full.json<{ error: { details: unknown } }>()).error.details).toEqual({
      reason: 'full',
    });
    expect((await flag(one, 'he', { note: 'second' })).status).toBe(200);
    expect(await count('card_flags')).toBe(CARD_FLAGS_MAX);
  });

  it('a trashed term is not listed but keeps its flag; a purged one loses it', async () => {
    const one = await termId('fx-word-1');
    await flag(one, 'he', { note: 'later' });
    expect((await req(`/admin/terms/${one}`, { method: 'DELETE' })).status).toBe(200);
    expect(await list()).toEqual([]);
    expect(await count('card_flags')).toBe(1);
    expect((await req(`/admin/trash/${one}/restore`, { method: 'POST', json: {} })).status).toBe(
      200,
    );
    expect((await list()).map((f) => f.note)).toEqual(['later']);

    await req(`/admin/terms/${one}`, { method: 'DELETE' });
    const purge = await req(`/admin/trash/${one}`, {
      method: 'DELETE',
      json: { confirm: 'PURGE' },
    });
    expect(purge.status).toBe(200);
    expect(await count('card_flags')).toBe(0);
  });
});

describe('GET /api/admin/terms/:id/card', () => {
  it('gives the card as rebuilt right after a save, and null when it is no longer playable', async () => {
    const one = await termId('fx-word-1');
    const before = await cardOf(one, 'he');
    expect(before).toMatchObject({ termId: one, front: { text: 'fx-word-1' } });

    const term = await (await req(`/admin/terms/${one}`)).json<AdminTerm>();
    const m = term.meanings[0]!;
    const saved = await req(`/admin/terms/${one}`, {
      method: 'PUT',
      json: {
        version: term.version,
        text: 'fx-word-1 fixed',
        meanings: [{ meaningId: m.meaningId, version: m.version, hints: ['Hint fixed.'] }],
        removeMeanings: [],
      },
    });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const after = await cardOf(one, 'he');
    expect(after?.front.text).toBe('fx-word-1 fixed');
    expect(after?.extras[0]?.hints).toEqual(['Hint fixed.']);

    // fx-word-4 has a gloss only: no Hebrew card.
    expect(await cardOf(await termId('fx-word-4'), 'he')).toBeNull();
  });

  it('checks the term and the direction', async () => {
    const one = await termId('fx-word-1');
    expect((await req(`/admin/terms/${one}/card?langTarget=en`)).status).toBe(400);
    expect((await req(`/admin/terms/${one}/card`)).status).toBe(400);
    expect(
      (await req('/admin/terms/00000000-0000-4000-8000-000000000009/card?langTarget=he')).status,
    ).toBe(404);
  });
});
