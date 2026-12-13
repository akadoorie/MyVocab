import type { SavedCard } from '@myvocab/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sitePageBackState } from '../../components/BackLink';
import { homeFor } from '../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { SavedPage } from './SavedPage';

// Synthetic data only.
const ONE = '00000000-0000-4000-8000-000000000021';
const CARD: SavedCard = {
  termId: ONE,
  text: 'sample-saved',
  lang: 'en',
  dir: 'ltr',
  langTarget: 'he',
  targetDir: 'rtl',
  card: {
    termId: ONE,
    multipleMeanings: false,
    front: { text: 'sample-saved' },
    back: {
      kind: 'translation',
      meanings: [{ translations: ['מילה-שמורה'], gloss: null }],
      literal: [],
      literalSameAsTranslation: false,
    },
    extras: [{ hints: ['A synthetic hint.'], synonyms: [] }],
  },
  topics: [{ id: 1, name: 'Home', nameHe: 'בית' }],
  savedAt: Date.UTC(2026, 10, 3),
};
const page = (cards: SavedCard[] = [CARD], { total = cards.length, limit = 300 } = {}) =>
  Response.json({ cards, total, nextCursor: null, limit });

function setup(routes: Parameters<typeof mockFetch>[0], user?: Parameters<typeof mockFetch>[1]) {
  const spy = mockFetch(routes, user);
  renderRoutes([{ path: '/saved', element: <SavedPage /> }], ['/saved']);
  return spy;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const REMOVE = 'Remove “sample-saved” from saved cards';
const UNDO = 'Undo: keep “sample-saved”';

/** The card in the list: a removed one is also named beside Undo. */
const inList = (text: string) =>
  within(screen.getByRole('list', { name: 'My saved cards' })).getByText(text);

describe('SavedPage (FR-L84)', () => {
  it('asks guests to sign-in', async () => {
    setup({}, null);
    expect(await screen.findByRole('heading', { name: 'Sign-in to continue' })).toBeVisible();
  });

  it('opened from a link on Home: "Back to Home", which returns there; otherwise none (D-256)', async () => {
    mockFetch({ 'GET /api/me/saved': () => page() });
    const { router } = renderRoutes(
      [
        { path: '/', element: <p>home page</p> },
        { path: '/saved', element: <SavedPage /> },
      ],
      ['/'],
    );
    await act(() => router.navigate('/saved', { state: sitePageBackState('home', '/') }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to Home' }));
    expect(await screen.findByText('home page')).toBeInTheDocument();
    await act(() => router.navigate('/saved'));
    expect(await screen.findByRole('heading', { name: 'My saved cards' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to Home' })).toBeNull();
  });

  it('lists saved cards with their direction, the card back, topics and the date', async () => {
    setup({ 'GET /api/me/saved': () => page() });
    const list = await screen.findByRole('list', { name: 'My saved cards' });
    const row = within(list).getByRole('listitem');
    expect(within(row).getByText('sample-saved')).toHaveAttribute('lang', 'en');
    expect(within(row).getByText('מילה-שמורה')).toHaveAttribute('dir', 'rtl');
    expect(within(row).getByText('EN → HE:', { exact: false })).toBeVisible();
    expect(within(row).getByText('Home')).toBeVisible();
    expect(screen.getByTestId('saved-counter')).toHaveTextContent('1 / 300 saved');
  });

  it('a removed card goes at once, with Undo for 7 s; then the server is told (D-234)', async () => {
    const remove = vi.fn(() => Response.json({ saved: false }));
    setup({ 'GET /api/me/saved': () => page(), [`DELETE /api/me/saved/${ONE}`]: remove });
    const bookmark = await screen.findByRole('button', { name: REMOVE });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(bookmark);
    expect(inList('sample-saved')).not.toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('sample-saved Removed');
    expect(screen.queryByTestId('saved-counter')).toBeNull(); // Undo is in its place
    // The keyboard goes on from Undo, and back to the card.
    const undo = screen.getByRole('button', { name: UNDO });
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(inList('sample-saved')).toBeVisible();
    expect(screen.getByRole('button', { name: REMOVE })).toHaveFocus();
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull();
    expect(screen.getByTestId('saved-counter')).toHaveTextContent('1 / 300 saved');
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: REMOVE }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText('No saved cards yet')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(5500));
    expect(remove).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull();
    expect(screen.queryByText('sample-saved')).toBeNull();
  });

  it('counts the saved cards out of the limit the server sends: yellow from 90%, "full" at it (D-247)', async () => {
    for (const [total, limit, state, text] of [
      [120, 300, 'room', '120 / 300 saved'],
      [44, 50, 'room', '44 / 50 saved'],
      [45, 50, 'near', '45 / 50 saved'],
      [50, 50, 'full', '50 / 50 · full'],
      [60, 50, 'full', '60 / 50 · full'], // the limit was lowered
    ] as const) {
      setup({ 'GET /api/me/saved': () => page([CARD], { total, limit }) });
      const counter = await screen.findByTestId('saved-counter');
      expect(counter).toHaveTextContent(text);
      expect(counter).toHaveAttribute('data-state', state);
      cleanup();
    }
  });

  it('keeps counting all saved cards during a search, removals and Undo included (D-247)', async () => {
    const two = { ...CARD, termId: ONE.replace('21', '22'), text: 'sample-second' };
    let gone = 0;
    setup({
      // Twelve saved cards; the search finds these two.
      'GET /api/me/saved': (_init, url) => {
        const found = [CARD, two].slice(gone);
        const searching = url.includes('q=sample');
        return page(found, { total: searching ? found.length : 12 - gone, limit: 20 });
      },
      [`DELETE /api/me/saved/${ONE}`]: () => {
        gone = 1;
        return Response.json({ saved: false });
      },
    });
    const counter = () => screen.findByTestId('saved-counter');
    expect(await counter()).toHaveTextContent('12 / 20 saved');
    expect(screen.queryByText(/matching/)).toBeNull();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'sample' } });
    expect(await screen.findByText('2 matching cards')).toBeVisible();
    expect(await counter()).toHaveTextContent('12 / 20 saved');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole('button', { name: REMOVE }));
    expect(screen.queryByTestId('saved-counter')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: UNDO }));
    expect(await counter()).toHaveTextContent('12 / 20 saved');
    fireEvent.click(screen.getByRole('button', { name: REMOVE }));
    await act(() => vi.advanceTimersByTimeAsync(7100));
    expect(gone).toBe(1);
    expect(await counter()).toHaveTextContent('11 / 20 saved');
    expect(await screen.findByText('1 matching card')).toBeVisible();
    expect(await counter()).toHaveTextContent('11 / 20 saved');

    // The ✕ empties the search, as deleting the text would (D-268).
    fireEvent.click(screen.getByRole('button', { name: /^Clear / }));
    expect(search).toHaveValue('');
    await waitFor(() => expect(screen.queryByText(/matching/)).toBeNull());
    expect(await counter()).toHaveTextContent('11 / 20 saved');
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(await counter()).toHaveTextContent('11 / 20 saved');
  });

  it('a row swiped left past a third is removed; a shorter swipe, a right one or a scroll is not (D-240)', async () => {
    setup({ 'GET /api/me/saved': () => page() });
    const row = await screen.findByTestId('swipe-row');
    Object.defineProperty(row, 'offsetWidth', { value: 360 });
    const swipe = (dx: number, dy = 0, pointerType = 'touch') => {
      const fire = (type: string, part: number) =>
        act(() => {
          row.dispatchEvent(
            Object.assign(new Event(type, { bubbles: true }), {
              pointerType,
              pointerId: 1,
              clientX: 300 + dx * part,
              clientY: 300 + dy * part,
            }),
          );
        });
      fire('pointerdown', 0);
      for (const part of [0.25, 0.5, 0.75, 1]) fire('pointermove', part);
      fire('pointerup', 1);
    };
    swipe(-100);
    swipe(200);
    swipe(-130, 200);
    swipe(-200, 0, 'mouse');
    expect(inList('sample-saved')).toBeVisible();
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull();
    swipe(-130);
    expect(inList('sample-saved')).not.toBeVisible();
    expect(screen.getByRole('button', { name: UNDO })).not.toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: UNDO }));
    expect(inList('sample-saved')).toBeVisible();
    expect(row.style.transform).toBe('');
  });

  it('several removed: Undo brings back the last one first (D-234)', async () => {
    const two = { ...CARD, termId: ONE.replace('21', '22'), text: 'sample-second' };
    setup({ 'GET /api/me/saved': () => page([CARD, two]) });
    fireEvent.click(await screen.findByRole('button', { name: REMOVE }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove “sample-second” from saved cards' }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('sample-second Removed');
    fireEvent.click(screen.getByRole('button', { name: 'Undo: keep “sample-second”' }));
    expect(inList('sample-second')).toBeVisible();
    expect(inList('sample-saved')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: UNDO }));
    expect(inList('sample-saved')).toBeVisible();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('leaving the page or hiding the tab sends a waiting removal at once (D-233)', async () => {
    const remove = vi.fn(() => Response.json({ saved: false }));
    setup({ 'GET /api/me/saved': () => page(), [`DELETE /api/me/saved/${ONE}`]: remove });
    fireEvent.click(await screen.findByRole('button', { name: REMOVE }));
    expect(remove).not.toHaveBeenCalled();
    cleanup();
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));

    setup({ 'GET /api/me/saved': () => page(), [`DELETE /api/me/saved/${ONE}`]: remove });
    fireEvent.click(await screen.findByRole('button', { name: REMOVE }));
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(2));
  });

  it('a removal that fails brings the card back and says so', async () => {
    setup({
      'GET /api/me/saved': () => page(),
      [`DELETE /api/me/saved/${ONE}`]: () => new Response(null, { status: 500 }),
    });
    fireEvent.click(await screen.findByRole('button', { name: REMOVE }));
    fireEvent(window, new Event('pagehide'));
    expect(await screen.findByText('Couldn’t remove the card. Please try again.')).toBeVisible();
    expect(screen.getByRole('button', { name: REMOVE })).toBeVisible();
  });

  it('the Cards view removes and brings back a card the same way (D-234)', async () => {
    setup({ 'GET /api/me/saved': () => page() });
    fireEvent.click(await screen.findByRole('button', { name: 'Cards' }));
    fireEvent.click(await screen.findByTestId('bookmark'));
    expect(screen.getByTestId('flip-card')).not.toBeVisible();
    // Still removed in the other view.
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(inList('sample-saved')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cards' }));
    fireEvent.click(screen.getByRole('button', { name: UNDO }));
    expect(screen.getByTestId('flip-card')).toBeVisible();
  });

  it('the Cards view shows flippable cards with the bookmark, and is remembered', async () => {
    setup({ 'GET /api/me/saved': () => page() });
    fireEvent.click(await screen.findByRole('button', { name: 'Cards' }));
    expect(await screen.findByTestId('bookmark')).toHaveAttribute('data-state', 'saved');
    expect(screen.getByTestId('flip-card')).toBeInTheDocument();
    cleanup();
    setup({ 'GET /api/me/saved': () => page() });
    expect(await screen.findByRole('button', { name: 'Cards' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('explains how cards get here when empty; says when saving is paused', async () => {
    setup({
      'GET /api/me/saved': () => page([]),
      'GET /api/home': () => Response.json(homeFor(TEST_USER, { saved: { enabled: false } })),
    });
    expect(await screen.findByText('No saved cards yet')).toBeVisible();
    // The icon itself, instead of its name, which screen readers still hear (D-245).
    const how = screen.getByText(/^Tap/);
    expect(how).toHaveTextContent('Tap the bookmark on a card to keep it here.');
    // Grey, with the yellow one that fades in over it.
    expect(how.querySelectorAll('svg')).toHaveLength(2);
    expect(
      await screen.findByText(
        'Saving cards is paused for now. You can still view and remove your saved cards.',
      ),
    ).toBeVisible();
  });
});
