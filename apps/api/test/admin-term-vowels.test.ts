import { env } from 'cloudflare:test';
import type { AdminTerm, AdminTermListResponse } from '@myvocab/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container';
import { api, authed, count, meaningOf, ORIGIN, seedFixtures, signIn } from './helpers';

/**
 * Terms that differ only in their vowel marks (D-269). One set of letters in a language is either
 * one term without vowels or only terms with vowels. Made-up letters only (synthetic content).
 */
const A = 'קֶלֶמ';
const B = 'קַלָּמ';
const BARE = 'קלמ';

let admin: { cookie: string; userId: string };

beforeEach(async () => {
  await seedFixtures();
  admin = await signIn('admin');
});

const req = (path: string, init: Parameters<typeof authed>[2] = {}) =>
  authed(admin.cookie, path, init);
const create = (text: string) =>
  req('/admin/terms', { method: 'POST', json: { lang: 'he', text } });
const created = async (text: string) => {
  const res = await create(text);
  expect(res.status, await res.clone().text()).toBe(201);
  return res.json<AdminTerm>();
};
const refusal = async (res: Response) => {
  expect(res.status).toBe(409);
  return (await res.json<{ error: { message: string; details: unknown } }>()).error;
};

describe('the same letters with and without vowels (D-269)', () => {
  it('two terms with the same letters and different vowels are both added, and a search without vowels finds both', async () => {
    const a = await created(A);
    const b = await created(B);
    expect(a.termId).not.toBe(b.termId);
    expect((await refusal(await create(A))).details).toMatchObject({ reason: 'duplicate' });
    const res = await req(`/admin/terms?lang=he&q=${encodeURIComponent(BARE)}`);
    const found = (await res.json<AdminTermListResponse>()).terms.map((t) => t.text);
    expect(found.sort()).toEqual([A, B].sort());
  });

  it('without vowels after terms with vowels: refused, naming them', async () => {
    const a = await created(A);
    const error = await refusal(await create(BARE));
    expect(error.message).toBe(
      `Same letters as “\u2068${A}\u2069”, which has vowels: write this one with vowels too`,
    );
    expect(error.details).toEqual({
      reason: 'same-letters',
      need: 'vowels-here',
      terms: [{ termId: a.termId, text: A }],
    });
  });

  it('with vowels after a term without them: refused until that one gets vowels', async () => {
    const bare = await created(BARE);
    const error = await refusal(await create(B));
    expect(error.message).toBe(
      `“\u2068${BARE}\u2069” has the same letters without vowels: add vowels to it first`,
    );
    expect(error.details).toMatchObject({ need: 'vowels-there', terms: [{ termId: bare.termId }] });
    const renamed = await req(`/admin/terms/${bare.termId}`, {
      method: 'PATCH',
      json: { version: bare.version, text: A },
    });
    expect(renamed.status).toBe(200);
    await created(B);
  });

  it('taking the vowels off one of a group with vowels is refused', async () => {
    const a = await created(A);
    await created(B);
    const res = await req(`/admin/terms/${a.termId}`, {
      method: 'PATCH',
      json: { version: a.version, text: BARE },
    });
    expect((await refusal(res)).details).toMatchObject({ need: 'vowels-here' });
  });

  it('a translation typed without vowels is never a guess between terms with vowels', async () => {
    await created(A);
    const meaning = await meaningOf('fx-word-4');
    const res = await req(`/admin/meanings/${meaning}/terms`, {
      method: 'POST',
      json: { lang: 'he', text: BARE },
    });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('write this one with vowels too');
    const exact = await req(`/admin/meanings/${meaning}/terms`, {
      method: 'POST',
      json: { lang: 'he', text: A },
    });
    expect(await exact.json()).toMatchObject({ created: false });
  });

  it('restore from Trash is blocked when it would mix them', async () => {
    const bare = await created(BARE);
    await req(`/admin/terms/${bare.termId}`, { method: 'DELETE' });
    await created(A);
    const res = await req(`/admin/trash/${bare.termId}/restore`, { method: 'POST', json: {} });
    const error = await refusal(res);
    expect(error.message).toMatch(/^Restore is blocked\. Same letters as/);
    expect(error.details).toMatchObject({ reason: 'same-letters', need: 'vowels-here' });
  });

  it('the CSV import reports a mix, in the file or with the existing terms', async () => {
    await created(A);
    const upload = (csv: string) => {
      const form = new FormData();
      form.append('file', new File([csv], 'batch.csv', { type: 'text/csv' }));
      return api('/admin/import?dryRun=true', {
        method: 'POST',
        headers: { Cookie: admin.cookie, Origin: ORIGIN },
        body: form,
      });
    };
    const report = await (
      await upload(`meaning,lang,text\nm1,he,${BARE}\nm2,he,${B}`)
    ).json<{ errors: { row: number; message: string }[] }>();
    expect(report.errors).toEqual([
      expect.objectContaining({
        row: 2,
        message: expect.stringContaining('write this term with vowels too'),
      }),
      expect.objectContaining({
        row: 3,
        message: expect.stringContaining('add vowels to it first'),
      }),
    ]);
    const fine = await (
      await upload(`meaning,lang,text\nm1,he,${A}\nm2,he,${B}`)
    ).json<{ errors: unknown[]; totals: { newTerms: number; mergedTerms: number } }>();
    expect(fine.errors).toEqual([]);
    expect(fine.totals).toMatchObject({ newTerms: 1, mergedTerms: 1 });
  });

  it('the hourly refresh re-keys a term the migration left with its old key; known words stay', async () => {
    const a = await created(A);
    // As the migration leaves it: the old key (no vowels) in both columns, marked for the refresh.
    await env.DB.prepare('UPDATE terms SET normalized_text = ?, letters_text = ? WHERE id = ?')
      .bind(BARE, BARE, a.termId)
      .run();
    await env.DB.prepare('INSERT INTO term_derived_pending (term_id, marked_at) VALUES (?, 0)')
      .bind(a.termId)
      .run();
    // Before the refresh the old key already counts as the same term.
    expect((await refusal(await create(A))).details).toMatchObject({ reason: 'duplicate' });
    const known = await count('user_known_terms');
    await createContainer(env.DB).maintenance.hourly();
    const row = await env.DB.prepare('SELECT normalized_text, letters_text FROM terms WHERE id = ?')
      .bind(a.termId)
      .first<{ normalized_text: string; letters_text: string }>();
    expect(row).toEqual({ normalized_text: A, letters_text: BARE });
    expect(await count('user_known_terms')).toBe(known);
    await created(B);
  });
});
