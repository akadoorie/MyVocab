import type { KnownTerm } from '@myvocab/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes } from '../../test/render';
import { KnownPage } from './KnownPage';

// Synthetic data only.
const ONE = '00000000-0000-4000-8000-000000000011';
const TWO = '00000000-0000-4000-8000-000000000012';
const ITEMS: KnownTerm[] = [
  {
    termId: ONE,
    text: 'sample-one',
    lang: 'en',
    dir: 'ltr',
    langTarget: 'he',
    targetDir: 'rtl',
    card: {
      termId: ONE,
      multipleMeanings: true,
      front: { text: 'sample-one' },
      back: {
        kind: 'translation',
        meanings: [{ translations: ['מילה-1', 'מילה-2'], gloss: null }],
        literal: [],
        literalSameAsTranslation: false,
      },
      extras: [{ hints: [], synonyms: [] }],
    },
    topics: [{ id: 1, name: 'Home', nameHe: 'בית' }],
    knownAt: Date.UTC(2026, 10, 1),
    knownInRound: 1,
  },
  {
    termId: TWO,
    text: 'sample-two',
    lang: 'en',
    dir: 'ltr',
    langTarget: 'en',
    targetDir: 'ltr',
    card: {
      termId: TWO,
      multipleMeanings: true,
      front: { text: 'sample-two' },
      back: {
        kind: 'gloss',
        meanings: [
          { translations: [], gloss: 'First meaning' },
          { translations: [], gloss: 'Second meaning' },
        ],
        literal: [],
        literalSameAsTranslation: false,
      },
      extras: [
        { hints: [], synonyms: [] },
        { hints: [], synonyms: [] },
      ],
    },
    topics: [],
    knownAt: Date.UTC(2026, 10, 2),
    knownInRound: 3,
  },
];

const page = (
  terms = ITEMS,
  total: number | null = terms.length,
  nextCursor: string | null = null,
) => Response.json({ terms, total, nextCursor });

function setup(routes: Parameters<typeof mockFetch>[0], user?: Parameters<typeof mockFetch>[1]) {
  const fetchSpy = mockFetch(routes, user);
  renderRoutes([{ path: '/known', element: <KnownPage /> }], ['/known']);
  return fetchSpy;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The term in the list: a returned one is also named beside Undo. */
const inList = (text: string) =>
  within(screen.getByRole('list', { name: 'My known terms' })).getByText(text);
/** Closing the page sends what is waiting for Undo at once. */
const closePage = () => fireEvent(window, new Event('pagehide'));

describe('KnownPage', () => {
  it('asks guests to sign-in', async () => {
    setup({}, null);
    expect(await screen.findByRole('heading', { name: 'Sign-in to continue' })).toBeVisible();
  });

  it('lists known terms with direction, the card back, topics and the round badge', async () => {
    setup({ 'GET /api/me/known': () => page() });
    const list = await screen.findByRole('list', { name: 'My known terms' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('sample-one')).toHaveAttribute('dir', 'ltr');
    expect(within(rows[0]!).getByText('מילה-1, מילה-2')).toHaveAttribute('dir', 'rtl');
    expect(within(rows[0]!).getByText('EN → HE:', { exact: false })).toBeVisible();
    expect(within(rows[0]!).getByText('Multiple meanings')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Home')).toBeVisible();
    expect(within(rows[0]!).getByText('Already knew')).toBeVisible();
    expect(within(rows[1]!).getByText('1. First meaning; 2. Second meaning')).toBeVisible();
    expect(within(rows[1]!).getByText('Learned here')).toBeVisible();
    expect(screen.getByText('2 known terms')).toBeVisible();
  });

  it('a returned row goes at once, with Undo for 7 s; then the server is told (D-241)', async () => {
    const restore = vi.fn((_init: RequestInit | undefined) => Response.json({ restored: 1 }));
    setup({ 'GET /api/me/known': () => page(), 'POST /api/me/known/restore': restore });
    const rows = await screen.findAllByRole('listitem');
    const giveBack = within(rows[0]!).getByRole('button', { name: 'Return to practice' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(giveBack);
    expect(inList('sample-one')).not.toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('sample-one Returned');
    expect(screen.getByText('1 known term')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Return all 1' })).toBeVisible();
    // The keyboard goes on from Undo, and back to the row.
    const undo = screen.getByRole('button', { name: 'Undo: keep “sample-one” known' });
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(inList('sample-one')).toBeVisible();
    expect(giveBack).toHaveFocus();
    expect(screen.getByText('2 known terms')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(restore).not.toHaveBeenCalled();

    fireEvent.click(giveBack);
    await act(() => vi.advanceTimersByTimeAsync(6500));
    expect(restore).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(restore).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(restore.mock.calls[0]![0]!.body))).toEqual({
      marks: [{ termId: ONE, langTarget: 'he' }],
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('sample-one')).toBeNull();
  });

  it('a row swiped left is returned, with Undo (D-241)', async () => {
    setup({ 'GET /api/me/known': () => page() });
    const row = (await screen.findAllByTestId('swipe-row'))[1]!;
    Object.defineProperty(row, 'offsetWidth', { value: 360 });
    const fire = (type: string, x: number) =>
      act(() => {
        row.dispatchEvent(
          Object.assign(new Event(type, { bubbles: true }), {
            pointerType: 'touch',
            pointerId: 1,
            clientX: x,
            clientY: 300,
          }),
        );
      });
    fire('pointerdown', 300);
    fire('pointermove', 250);
    fire('pointermove', 160);
    fire('pointerup', 160);
    expect(inList('sample-two')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Undo: keep “sample-two” known' }));
    expect(inList('sample-two')).toBeVisible();
  });

  it('leaving the page sends a waiting return at once; one that fails brings the row back', async () => {
    const restore = vi.fn(() => Response.json({ restored: 1 }));
    setup({ 'GET /api/me/known': () => page(), 'POST /api/me/known/restore': restore });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Return to practice' }))[0]!);
    expect(restore).not.toHaveBeenCalled();
    cleanup();
    await waitFor(() => expect(restore).toHaveBeenCalledTimes(1));

    setup({
      'GET /api/me/known': () => page(),
      'POST /api/me/known/restore': () => new Response(null, { status: 500 }),
    });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Return to practice' }))[0]!);
    closePage();
    expect(
      await screen.findByText('Couldn’t return the terms. Please try again.'),
    ).toBeInTheDocument();
    expect(inList('sample-one')).toBeVisible();
  });

  it('returns selected rows together, with one Undo (D-241)', async () => {
    const restore = vi.fn((_init: RequestInit | undefined) => Response.json({ restored: 2 }));
    setup({ 'GET /api/me/known': () => page(), 'POST /api/me/known/restore': restore });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select sample-one (EN → HE)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select sample-two (EN → EN)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return 2 selected' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 terms Returned');
    expect(inList('sample-one')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Undo: keep 2 terms known' }));
    expect(inList('sample-one')).toBeVisible();
    expect(inList('sample-two')).toBeVisible();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select sample-one (EN → HE)' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select sample-two (EN → EN)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return 2 selected' }));
    closePage();
    await waitFor(() => expect(restore).toHaveBeenCalled());
    expect(JSON.parse(String(restore.mock.calls[0]![0]!.body))).toEqual({
      marks: [
        { termId: ONE, langTarget: 'he' },
        { termId: TWO, langTarget: 'en' },
      ],
    });
  });

  it('lists a term known in two directions as two rows, returned separately (D-028)', async () => {
    const restore = vi.fn((_init: RequestInit | undefined) => Response.json({ restored: 1 }));
    const twoWays: KnownTerm = { ...ITEMS[0]!, langTarget: 'en', targetDir: 'ltr' };
    setup({
      'GET /api/me/known': () => page([ITEMS[0]!, twoWays]),
      'POST /api/me/known/restore': restore,
    });
    const rows = await screen.findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).getByText('EN → EN:', { exact: false })).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select sample-one (EN → EN)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return 1 selected' }));
    closePage();
    await waitFor(() => expect(restore).toHaveBeenCalled());
    expect(JSON.parse(String(restore.mock.calls[0]![0]!.body))).toEqual({
      marks: [{ termId: ONE, langTarget: 'en' }],
    });
  });

  it('filters by direction, including the gloss direction (D-028)', async () => {
    const fetchSpy = setup({ 'GET /api/me/known': () => page() });
    const select = await screen.findByLabelText('Direction');
    // The directions come from the languages in the home data.
    await within(select).findByRole('option', { name: 'English → Hebrew' });
    const options = within(select)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual([
      'All',
      'English → English (gloss)',
      'English → Hebrew',
      'Hebrew → English',
      'Hebrew → Hebrew (gloss)',
    ]);
    fireEvent.change(select, { target: { value: 'en:he' } });
    await waitFor(() =>
      expect(
        fetchSpy.mock.calls.some(
          ([u]) => /lang=en/.test(String(u)) && /langTarget=he/.test(String(u)),
        ),
      ).toBe(true),
    );
  });

  it('returns all filtered rows after a confirmation', async () => {
    const restore = vi.fn((_init: RequestInit | undefined) => Response.json({ restored: 1 }));
    const fetchSpy = setup({
      'GET /api/me/known': (_init, url) => (url.includes('topicId=1') ? page([ITEMS[1]!]) : page()),
      'POST /api/me/known/restore': restore,
    });
    await screen.findAllByRole('listitem');
    fireEvent.change(screen.getByLabelText('Topic'), { target: { value: '1' } });
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('topicId=1'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Return all 1' }));
    const dialog = screen.getByRole('dialog', { name: 'Return 1 term to practice?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Return all 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Return them' }));
    await waitFor(() => expect(restore).toHaveBeenCalled());
    expect(JSON.parse(String(restore.mock.calls[0]![0]!.body))).toEqual({
      filter: { topicId: 1 },
    });
    expect(await screen.findByText('1 term is back in practice')).toBeVisible();
  });

  it('loads more pages with the cursor', async () => {
    setup({
      'GET /api/me/known': (_init, url) =>
        url.includes('cursor=c1') ? page([ITEMS[1]!], null) : page([ITEMS[0]!], 2, 'c1'),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('explains how terms get here when the list is empty', async () => {
    setup({ 'GET /api/me/known': () => page([], 0) });
    expect(await screen.findByText('No known terms yet')).toBeVisible();
    // The green button itself, small, instead of its description (D-239).
    expect(screen.getByText('I know')).toHaveClass('text-btn--know');
  });
});
