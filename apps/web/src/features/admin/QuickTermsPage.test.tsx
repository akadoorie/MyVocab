import type { QuickTerm, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { QUICK_TERM_LANG_KEY } from './QuickTermForm';

/** Quick terms (D-274). Synthetic text only. */

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };
const language = (code: string, name: string, dir: 'ltr' | 'rtl', sortOrder: number) => ({
  code,
  name,
  nativeName: name,
  nameHe: name,
  dir,
  script: dir === 'rtl' ? 'Hebr' : 'Latn',
  isActive: true,
  labels: EMPTY_CARD_LABELS,
  sortOrder,
});
const LANGUAGES = {
  languages: [language('en', 'English', 'ltr', 0), language('he', 'Hebrew', 'rtl', 1)],
  directions: directionsOf(['en', 'he']),
};
const quick = (over: Partial<QuickTerm>): QuickTerm => ({
  id: '44444444-4444-4444-8444-444444444444',
  lang: 'en',
  dir: 'ltr',
  text: 'fx-quikc',
  note: null,
  createdAt: Date.now() - 2 * 3_600_000,
  existingTerm: null,
  ...over,
});

function setup(path: string, list: QuickTerm[], extra: Parameters<typeof mockFetch>[0] = {}) {
  const posts: unknown[] = [];
  const deletes: string[] = [];
  let waiting = [...list];
  mockFetch(
    {
      'GET /api/admin/languages': () => Response.json(LANGUAGES),
      'GET /api/admin/topics/names': () => Response.json({ topics: [] }),
      'GET /api/admin/quick-terms': () => Response.json({ quickTerms: waiting }),
      'POST /api/admin/quick-terms': (init) => {
        const body = JSON.parse(String(init?.body)) as { lang: string; text: string };
        posts.push(body);
        if (body.text === 'fx-taken') {
          return Response.json(
            { error: { code: 'CONFLICT', message: 'Already in the list' } },
            { status: 409 },
          );
        }
        const added = quick({
          id: `55555555-5555-4555-8555-${String(posts.length).padStart(12, '0')}`,
          lang: body.lang,
          text: body.text,
          createdAt: Date.now(),
        });
        waiting = [added, ...waiting];
        return Response.json(added, { status: 201 });
      },
      'DELETE /api/admin/quick-terms/44444444-4444-4444-8444-444444444444': () => {
        deletes.push('44444444-4444-4444-8444-444444444444');
        waiting = [];
        return Response.json({ ok: true });
      },
      ...extra,
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
  return { posts, deletes };
}

beforeEach(() => window.localStorage.removeItem(QUICK_TERM_LANG_KEY));
afterEach(() => vi.restoreAllMocks());

describe('Quick terms page', () => {
  it('Enter adds the term with its note, empties both fields and keeps the focus on the term', async () => {
    const { posts } = setup('/admin/quick-terms', []);
    const text = await screen.findByLabelText('Term');
    await waitFor(() => expect(text).toHaveFocus());
    fireEvent.change(text, { target: { value: 'fx-new' } });
    const note = screen.getByLabelText('Note (optional)');
    fireEvent.change(note, { target: { value: 'heard it' } });
    fireEvent.submit(note.closest('form')!);
    await waitFor(() => expect(posts).toEqual([{ lang: 'en', text: 'fx-new', note: 'heard it' }]));
    await waitFor(() => expect(text).toHaveValue(''));
    expect(note).toHaveValue('');
    expect(text).toHaveFocus();
    expect(await screen.findByText('Waiting · 1')).toBeVisible();
  });

  it('keeps the last language chosen, and types in its direction', async () => {
    const { posts } = setup('/admin/quick-terms', []);
    fireEvent.click(await screen.findByRole('radio', { name: 'Hebrew' }));
    expect(screen.getByRole('radio', { name: 'Hebrew' })).toHaveAttribute('aria-checked', 'true');
    expect(window.localStorage.getItem(QUICK_TERM_LANG_KEY)).toBe('he');
    const text = screen.getByLabelText('Term');
    expect(text).toHaveAttribute('dir', 'rtl');
    fireEvent.change(text, { target: { value: 'מילה-חדשה' } });
    fireEvent.submit(text.closest('form')!);
    await waitFor(() => expect(posts).toEqual([{ lang: 'he', text: 'מילה-חדשה' }]));
  });

  it('a refused add keeps the text and says why', async () => {
    setup('/admin/quick-terms', []);
    const text = await screen.findByLabelText('Term');
    fireEvent.change(text, { target: { value: 'fx-taken' } });
    fireEvent.submit(text.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Already in the list');
    expect(text).toHaveValue('fx-taken');
  });

  it('lists each with its note, Make a term and ✕; one that is a term already links to it', async () => {
    const termId = '66666666-6666-4666-8666-666666666666';
    const { deletes } = setup('/admin/quick-terms', [
      quick({ note: 'a rough meaning' }),
      quick({
        id: '77777777-7777-4777-8777-777777777777',
        text: 'fx-word',
        existingTerm: { termId, text: 'fx-word' },
      }),
    ]);
    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('a rough meaning')).toBeVisible();
    expect(within(items[0]!).getByText('EN · 2 h')).toBeVisible();
    expect(within(items[0]!).getByRole('link', { name: 'Make a term' })).toHaveAttribute(
      'href',
      '/admin/terms/new?quick=44444444-4444-4444-8444-444444444444',
    );
    expect(within(items[1]!).queryByRole('link', { name: 'Make a term' })).toBeNull();
    expect(within(items[1]!).getByRole('link', { name: /fx-word/ })).toHaveAttribute(
      'href',
      `/admin/terms/${termId}`,
    );
    expect(deletes).toEqual([]);
  });

  it('✕ removes one at once, with Undo beside the count; the server is told when Undo is over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { deletes } = setup('/admin/quick-terms', [
      quick({}),
      quick({ id: '77777777-7777-4777-8777-777777777777', text: 'fx-other' }),
    ]);
    const row = within(await screen.findByTestId('sticky-row'));
    expect(row.getByText('Waiting · 2')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Remove “fx-quikc”' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(row.getByText('Waiting · 1')).toBeVisible();
    expect(row.getByRole('status')).toHaveTextContent('fx-quikc Removed');
    const undo = row.getByRole('button', { name: 'Undo: keep “fx-quikc”' });
    expect(undo).toHaveTextContent('Undo');
    expect(undo).toHaveFocus();

    // Undo brings it back to its place, and nothing was sent.
    fireEvent.click(undo);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('fx-quikc');
    expect(row.getByText('Waiting · 2')).toBeVisible();
    expect(row.queryByRole('button', { name: /Undo/ })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(deletes).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove “fx-quikc”' }));
    await act(() => vi.advanceTimersByTimeAsync(6500));
    expect(deletes).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(deletes).toEqual(['44444444-4444-4444-8444-444444444444']);
    expect(row.queryByRole('button', { name: /Undo/ })).toBeNull();
    vi.useRealTimers();
  });

  it('edits the term and the note in place: saved on leaving or Enter, Esc puts it back (D-277)', async () => {
    const patches: unknown[] = [];
    setup('/admin/quick-terms', [quick({ note: 'old note' })], {
      'PATCH /api/admin/quick-terms/44444444-4444-4444-8444-444444444444': (init) => {
        const body = JSON.parse(String(init?.body)) as { text?: string; note?: string };
        patches.push(body);
        if (body.text === 'fx-taken') {
          return Response.json(
            { error: { code: 'CONFLICT', message: 'Already in the list' } },
            { status: 409 },
          );
        }
        return Response.json(
          quick({ text: body.text ?? 'fx-quikc', note: body.note === '' ? null : 'old note' }),
        );
      },
    });
    const term = await screen.findByRole('textbox', { name: 'Term “fx-quikc”' });
    expect(term).toHaveValue('fx-quikc');
    const note = screen.getByRole('textbox', { name: 'Note on “fx-quikc”' });
    expect(note).toHaveValue('old note');

    // Leaving it unchanged sends nothing; Esc puts back the saved text.
    fireEvent.blur(term);
    fireEvent.change(term, { target: { value: 'fx-wrong' } });
    fireEvent.keyDown(term, { key: 'Escape' });
    fireEvent.blur(term);
    expect(term).toHaveValue('fx-quikc');
    expect(patches).toEqual([]);

    // Enter saves; the row's names follow the new text.
    term.focus();
    fireEvent.change(term, { target: { value: 'fx-quick' } });
    fireEvent.keyDown(term, { key: 'Enter' });
    await waitFor(() => expect(patches).toEqual([{ text: 'fx-quick' }]));
    // Said beside the count, where Undo shows, not in a toast.
    expect(await within(screen.getByTestId('sticky-row')).findByRole('status')).toHaveTextContent(
      '✓Saved',
    );
    expect(await screen.findByRole('textbox', { name: 'Term “fx-quick”' })).toHaveValue('fx-quick');

    // A refused change stays in the field, with the reason.
    const renamed = screen.getByRole('textbox', { name: 'Term “fx-quick”' });
    fireEvent.change(renamed, { target: { value: 'fx-taken' } });
    fireEvent.blur(renamed);
    expect(await screen.findByRole('alert')).toHaveTextContent('Already in the list');
    expect(renamed).toHaveValue('fx-taken');

    // ✕ empties the note; leaving it removes the note.
    const noteField = screen.getByRole('textbox', { name: 'Note on “fx-quick”' });
    fireEvent.click(screen.getByRole('button', { name: 'Clear Note on “fx-quick”' }));
    expect(noteField).toHaveValue('');
    fireEvent.blur(noteField);
    await waitFor(() => expect(patches).toContainEqual({ note: '' }));
  });

  it('⧉ copies the term and the note', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    setup('/admin/quick-terms', [quick({ note: 'a rough meaning' })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy “fx-quikc”' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy the note on “fx-quikc”' }));
    expect(writeText.mock.calls).toEqual([['fx-quikc'], ['a rough meaning']]);
    expect(await screen.findByText('Copied')).toBeVisible();
  });

  it('shows the waiting count in the menu', async () => {
    setup('/admin/quick-terms', [quick({})]);
    const nav = await screen.findAllByRole('link', { name: /Quick terms/ });
    await waitFor(() => expect(nav[0]).toHaveTextContent('Quick terms1'));
  });
});

describe('New term from a quick term', () => {
  it('fills in its language and text, shows its note, and sends its id', async () => {
    const posts: unknown[] = [];
    setup(
      '/admin/terms/new?quick=44444444-4444-4444-8444-444444444444',
      [quick({ lang: 'he', dir: 'rtl', text: 'מילה-שגויה', note: 'a rough meaning' })],
      {
        'POST /api/admin/terms': (init) => {
          posts.push(JSON.parse(String(init?.body)));
          return Response.json(
            { error: { code: 'VALIDATION_ERROR', message: 'stop here' } },
            { status: 400 },
          );
        },
      },
    );
    const text = await screen.findByLabelText('Text (front of the card)');
    await waitFor(() => expect(text).toHaveValue('מילה-שגויה'));
    expect(screen.getByLabelText('Language')).toHaveValue('he');
    expect(screen.getByText('From a quick term')).toBeVisible();
    expect(screen.getByText('a rough meaning')).toBeVisible();

    // The spelling is fixed on the way.
    fireEvent.change(text, { target: { value: 'מילה-נכונה' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(posts).toEqual([
        expect.objectContaining({
          lang: 'he',
          text: 'מילה-נכונה',
          quickTermId: '44444444-4444-4444-8444-444444444444',
        }),
      ]),
    );
  });
});

describe('Cards to fix on Quick terms (D-281)', () => {
  const TERM = '66666666-6666-4666-8666-666666666666';
  const flag = {
    termId: TERM,
    lang: 'en',
    dir: 'ltr',
    text: 'fx-flagged',
    langTarget: 'he',
    note: 'gloss reads oddly',
    createdAt: Date.now() - 3 * 60_000,
  };

  it('lists each with its direction, age and note, Fix and ✓; ✓ marks it fixed with Undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const deletes: string[] = [];
    setup('/admin/quick-terms', [quick({})], {
      'GET /api/admin/card-flags': () => Response.json({ cardFlags: deletes.length ? [] : [flag] }),
      [`DELETE /api/admin/card-flags/${TERM}/he`]: () => {
        deletes.push(TERM);
        return Response.json({ ok: true });
      },
    });
    const item = await screen.findByTestId('card-flag');
    expect(item).toHaveTextContent('fx-flagged');
    expect(item).toHaveTextContent('gloss reads oddly');
    expect(item).toHaveTextContent('EN → HE · 3 min');
    expect(within(item).getByRole('link', { name: 'Fix “fx-flagged”' })).toHaveAttribute(
      'href',
      `/admin/terms/${TERM}?view=he`,
    );
    expect(screen.getByText('To fix · 1')).toBeInTheDocument();

    fireEvent.click(within(item).getByRole('button', { name: 'Mark “fx-flagged” fixed' }));
    expect(screen.queryByTestId('card-flag')).toBeNull();
    expect(screen.getByText('To fix · 0')).toBeInTheDocument();
    const undo = screen.getByRole('button', { name: 'Undo: keep “fx-flagged” to fix' });
    fireEvent.click(undo);
    expect(await screen.findByTestId('card-flag')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark “fx-flagged” fixed' }));
    await act(() => vi.advanceTimersByTimeAsync(7200));
    expect(deletes).toEqual([TERM]);
    vi.useRealTimers();
  });

  it('the menu counts quick terms and cards to fix together', async () => {
    setup('/admin/quick-terms', [quick({})], {
      'GET /api/admin/card-flags': () => Response.json({ cardFlags: [flag] }),
    });
    const nav = await screen.findAllByRole('link', { name: /Quick terms/ });
    await waitFor(() => expect(nav[0]).toHaveTextContent('Quick terms2'));
  });

  it('shows no "To fix" list while none is flagged', async () => {
    setup('/admin/quick-terms', [quick({})], {
      'GET /api/admin/card-flags': () => Response.json({ cardFlags: [] }),
    });
    await screen.findByText('Waiting · 1');
    expect(screen.queryByText(/To fix/)).toBeNull();
  });
});
