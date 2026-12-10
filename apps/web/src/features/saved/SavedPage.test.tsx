import type { SavedCard } from '@myvocab/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const page = (cards: SavedCard[] = [CARD]) =>
  Response.json({ cards, total: cards.length, nextCursor: null });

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

  it('lists saved cards with their direction, the card back, topics and the date', async () => {
    setup({ 'GET /api/me/saved': () => page() });
    const list = await screen.findByRole('list', { name: 'My saved cards' });
    const row = within(list).getByRole('listitem');
    expect(within(row).getByText('sample-saved')).toHaveAttribute('lang', 'en');
    expect(within(row).getByText('מילה-שמורה')).toHaveAttribute('dir', 'rtl');
    expect(within(row).getByText('EN → HE:', { exact: false })).toBeVisible();
    expect(within(row).getByText('Home')).toBeVisible();
    expect(screen.getByText('1 saved card')).toBeVisible();
  });

  it('a removed card goes at once, with Undo for 7 s; then the server is told (D-234)', async () => {
    const remove = vi.fn(() => Response.json({ saved: false }));
    setup({ 'GET /api/me/saved': () => page(), [`DELETE /api/me/saved/${ONE}`]: remove });
    const bookmark = await screen.findByRole('button', { name: REMOVE });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(bookmark);
    expect(inList('sample-saved')).not.toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('sample-saved Removed');
    expect(screen.queryByText('1 saved card')).toBeNull();
    // The keyboard goes on from Undo, and back to the card.
    const undo = screen.getByRole('button', { name: UNDO });
    expect(undo).toHaveFocus();
    fireEvent.click(undo);
    expect(inList('sample-saved')).toBeVisible();
    expect(screen.getByRole('button', { name: REMOVE })).toHaveFocus();
    expect(screen.queryByRole('button', { name: UNDO })).toBeNull();
    expect(screen.getByText('1 saved card')).toBeVisible();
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
