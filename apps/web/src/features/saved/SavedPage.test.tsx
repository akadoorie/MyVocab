import type { SavedCard } from '@myvocab/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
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
      meanings: [{ translations: ['מילה-שמורה'], explanation: null }],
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
afterEach(() => vi.restoreAllMocks());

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

  it('removes a card at once', async () => {
    const remove = vi.fn(() => Response.json({ saved: false }));
    setup({ 'GET /api/me/saved': () => page(), [`DELETE /api/me/saved/${ONE}`]: remove });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove from saved cards' }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(await screen.findByText('Removed from saved cards')).toBeVisible();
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
    expect(
      await screen.findByText(
        'Saving cards is paused for now. You can still view and remove your saved cards.',
      ),
    ).toBeVisible();
  });
});
