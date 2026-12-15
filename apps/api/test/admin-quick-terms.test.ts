import { env } from 'cloudflare:test';
import { QUICK_TERMS_MAX, type AdminTerm, type QuickTerm } from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { authed, count, seedFixtures, signIn, termId } from './helpers';

/** Quick terms (D-274): typed in a hurry, made into terms later. */

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const add = (json: unknown) => req('/admin/quick-terms', { method: 'POST', json });
const list = async () => {
  const res = await req('/admin/quick-terms');
  expect(res.status).toBe(200);
  return (await res.json<{ quickTerms: QuickTerm[] }>()).quickTerms;
};
const audit = async () =>
  (
    await env.DB.prepare(
      "SELECT action, entity_id FROM audit_log WHERE entity_type IN ('quickTerm', 'term') ORDER BY id",
    ).all<{ action: string; entity_id: string }>()
  ).results;

describe('quick terms', () => {
  it('adds, lists newest first and removes, each with an audit entry', async () => {
    const first = await add({ lang: 'en', text: '  fx-quick-1  ', note: ' heard it ' });
    expect(first.status).toBe(201);
    const a = await first.json<QuickTerm>();
    expect(a).toMatchObject({
      lang: 'en',
      dir: 'ltr',
      text: 'fx-quick-1',
      note: 'heard it',
      existingTerm: null,
    });
    const b = await (await add({ lang: 'he', text: 'מילה-חדשה-9' })).json<QuickTerm>();
    expect(b).toMatchObject({ dir: 'rtl', note: null });

    expect((await list()).map((q) => q.id)).toEqual([b.id, a.id]);
    const removed = await req(`/admin/quick-terms/${a.id}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect((await list()).map((q) => q.id)).toEqual([b.id]);
    expect(await audit()).toEqual([
      { action: 'quickTerm.create', entity_id: a.id },
      { action: 'quickTerm.create', entity_id: b.id },
      { action: 'quickTerm.delete', entity_id: a.id },
    ]);
    expect((await req(`/admin/quick-terms/${a.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('refuses the same letters twice in one language, but not in another', async () => {
    expect((await add({ lang: 'en', text: 'fx-quick-2' })).status).toBe(201);
    const again = await add({ lang: 'en', text: 'FX-Quick-2!' });
    expect(again.status).toBe(409);
    expect((await again.json<{ error: { details: unknown } }>()).error.details).toEqual({
      reason: 'duplicate',
    });
    expect((await add({ lang: 'he', text: 'fx-quick-2' })).status).toBe(201);
  });

  it('checks the language, the text and the note', async () => {
    expect((await add({ lang: 'xx', text: 'fx-quick-3' })).status).toBe(400);
    expect((await add({ lang: 'en', text: '  ' })).status).toBe(400);
    expect((await add({ lang: 'en', text: 'x'.repeat(201) })).status).toBe(400);
    expect((await add({ lang: 'en', text: 'fx-quick-3', note: 'n'.repeat(301) })).status).toBe(400);
    expect((await add({ lang: 'en', text: 'fx-quick-3', extra: 1 })).status).toBe(400);
    expect(await count('quick_terms')).toBe(0);
  });

  it(`refuses an add when ${QUICK_TERMS_MAX} are waiting`, async () => {
    const values = Array.from(
      { length: QUICK_TERMS_MAX },
      (_, i) =>
        `('00000000-0000-4000-8000-${String(i).padStart(12, '0')}', 'en', 'fx-${i}', 'fx-${i}', 1)`,
    );
    for (let i = 0; i < values.length; i += 100) {
      await env.DB.prepare(
        `INSERT INTO quick_terms (id, lang, text, letters_text, created_at) VALUES ${values.slice(i, i + 100).join(',')}`,
      ).run();
    }
    const full = await add({ lang: 'en', text: 'fx-quick-full' });
    expect(full.status).toBe(409);
    expect((await full.json<{ error: { details: unknown } }>()).error.details).toEqual({
      reason: 'full',
    });
    expect(await count('quick_terms')).toBe(QUICK_TERMS_MAX);
  });

  it('shows a term with the same letters (vowel marks aside), and stops showing it once trashed', async () => {
    const q = await (await add({ lang: 'he', text: 'מִילָה-1' })).json<QuickTerm>();
    const id = await termId('מילה-1');
    expect(q.existingTerm).toEqual({ termId: id, text: 'מילה-1' });
    await req(`/admin/terms/${id}`, { method: 'DELETE' });
    expect((await list())[0]!.existingTerm).toBeNull();
  });

  it('making a term from it removes it in the same batch; a refused create keeps it', async () => {
    const q = await (await add({ lang: 'en', text: 'fx-quikc-4' })).json<QuickTerm>();

    // A refused create (the text is a term already) leaves the entry in place.
    const refused = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-word-1', quickTermId: q.id },
    });
    expect(refused.status).toBe(409);
    expect((await list()).map((x) => x.id)).toEqual([q.id]);

    // The spelling fixed on the way.
    const made = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-quick-4', quickTermId: q.id },
    });
    expect(made.status).toBe(201);
    const term = await made.json<AdminTerm>();
    expect(term.text).toBe('fx-quick-4');
    expect(await list()).toEqual([]);
    const entry = await env.DB.prepare(
      "SELECT details FROM audit_log WHERE action = 'term.create' AND entity_id = ?",
    )
      .bind(term.termId)
      .first<{ details: string }>();
    expect(JSON.parse(entry!.details)).toMatchObject({ fromQuickTerm: q.id });
  });

  it('edits the text or the note (D-277), checked as when adding, with an audit entry', async () => {
    const q = await (
      await add({ lang: 'he', text: 'מילה-שגויה', note: 'old note' })
    ).json<QuickTerm>();
    await add({ lang: 'he', text: 'מילה-אחרת' });
    const patch = (json: unknown, id = q.id) =>
      req(`/admin/quick-terms/${id}`, { method: 'PATCH', json });

    // The text: cleaned, and its letters follow it, so a term with them shows.
    const fixed = await patch({ text: '  מִילָה-1 ' });
    expect(fixed.status).toBe(200);
    expect(await fixed.json<QuickTerm>()).toMatchObject({
      id: q.id,
      text: 'מִילָה-1',
      note: 'old note',
      existingTerm: { termId: await termId('מילה-1'), text: 'מילה-1' },
    });
    // The note alone; empty removes it.
    expect(await (await patch({ note: ' new note ' })).json<QuickTerm>()).toMatchObject({
      text: 'מִילָה-1',
      note: 'new note',
    });
    expect((await (await patch({ note: '' })).json<QuickTerm>()).note).toBeNull();

    // The letters of another entry, an empty text, a long note, nothing, or no such entry.
    const taken = await patch({ text: 'מילה-אחרת' });
    expect(taken.status).toBe(409);
    expect((await taken.json<{ error: { details: unknown } }>()).error.details).toEqual({
      reason: 'duplicate',
    });
    expect((await patch({ text: ' ' })).status).toBe(400);
    expect((await patch({ note: 'n'.repeat(301) })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ text: 'x', lang: 'en' })).status).toBe(400);
    expect((await patch({ text: 'x' }, '00000000-0000-4000-8000-000000000009')).status).toBe(404);
    expect((await list()).find((x) => x.id === q.id)).toMatchObject({
      text: 'מִילָה-1',
      note: null,
    });

    const entries = await env.DB.prepare(
      "SELECT details FROM audit_log WHERE action = 'quickTerm.update' AND entity_id = ? ORDER BY id",
    )
      .bind(q.id)
      .all<{ details: string }>();
    expect(entries.results.map((e) => JSON.parse(e.details))).toEqual([
      {
        before: { text: 'מילה-שגויה', note: 'old note' },
        after: { text: 'מִילָה-1', note: 'old note' },
      },
      { before: { text: 'מִילָה-1', note: 'old note' }, after: { text: 'מִילָה-1', note: 'new note' } },
      { before: { text: 'מִילָה-1', note: 'new note' }, after: { text: 'מִילָה-1', note: null } },
    ]);
  });

  it('a term made from a quick term that is already gone is still created', async () => {
    const made = await req('/admin/terms', {
      method: 'POST',
      json: { lang: 'en', text: 'fx-quick-5', quickTermId: '00000000-0000-4000-8000-000000000009' },
    });
    expect(made.status).toBe(201);
  });
});
