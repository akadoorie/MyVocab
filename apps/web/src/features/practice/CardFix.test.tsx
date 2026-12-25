import type { AdminTerm, CardFlagSave, SessionUser } from '@myvocab/contracts';
import { createPractice, EMPTY_CARD_LABELS, type ReadyCard } from '@myvocab/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { ToastProvider } from '../../components/Toast';
import { directionsOf, makeCard, termIdOf } from '../../test/fixtures';
import { mockFetch, TEST_USER } from '../../test/render';
import { PracticePage } from './PracticePage';
import { loadPractice, savePractice } from './practice-storage';

/** Fixing a card from a practice (D-281): ✎ on the card, admins only. Synthetic content only. */

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };
const IDS = [1, 2, 3];
const PRACTICE = createPractice(IDS.map(termIdOf), 42);
/** The practice's first card (the order is shuffled). */
const FIRST = PRACTICE.order[0]!;
const N = IDS.find((n) => termIdOf(n) === FIRST)!;
const TEXT = `sample-${N}`;
const HE_ID = '33333333-3333-4333-8333-333333333333';
const TERM: AdminTerm = {
  termId: FIRST,
  text: TEXT,
  lang: 'en',
  isCard: true,
  awaitingApproval: false,
  inSampleSet: true,
  topicIds: [],
  topics: [],
  literal: {},
  literalSameAsTranslation: [],
  meanings: [
    {
      meaningId: '22222222-2222-4222-8222-222222222222',
      version: 1,
      glosses: {},
      terms: [
        {
          termId: HE_ID,
          lang: 'he',
          text: 'מילה-1',
          isCard: false,
          awaitingApproval: false,
          hints: [],
          otherSynonyms: [],
        },
      ],
      hints: ['Hint for sample 1.'],
      otherSynonyms: [],
    },
  ],
  version: 3,
  createdAt: 1,
  updatedAt: 1,
  savedCount: 0,
  warnings: [],
  playableTargets: ['he'],
};
const language = (code: string, name: string, dir: string, sortOrder: number) => ({
  code,
  name,
  nativeName: name,
  nameHe: name,
  dir,
  script: code === 'he' ? 'Hebr' : 'Latn',
  isActive: true,
  labels: EMPTY_CARD_LABELS,
  sortOrder,
});
const {
  direction: _direction,
  saved: _saved,
  ...FIXED_CARD
} = makeCard(N, {
  front: { text: `${TEXT} fixed` },
});

/** The full editor's page, as far as these tests go: its way back. */
function EditorStub() {
  const back = useBackFrom();
  return back ? <BackLink text={`Back to ${back.label}`} /> : <p>no way back</p>;
}

function setup({
  user = ADMIN,
  card = FIXED_CARD as ReadyCard | null,
}: { user?: SessionUser; card?: ReadyCard | null } = {}) {
  const flags: { termId: string; langTarget: string; body: CardFlagSave }[] = [];
  const saves: unknown[] = [];
  mockFetch(
    {
      'GET /api/admin/languages': () =>
        Response.json({
          languages: [language('en', 'English', 'ltr', 0), language('he', 'Hebrew', 'rtl', 1)],
          directions: directionsOf(['en', 'he']),
        }),
      'GET /api/admin/topics/names': () => Response.json({ topics: [] }),
      'GET /api/admin/card-flags': () =>
        Response.json({
          cardFlags: flags.map((f) => ({
            termId: f.termId,
            lang: 'en',
            dir: 'ltr',
            text: TEXT,
            langTarget: f.langTarget,
            note: f.body.note || null,
            createdAt: 1,
          })),
        }),
      [`PUT /api/admin/card-flags/${FIRST}/he`]: (init) => {
        const body = JSON.parse(String(init?.body)) as CardFlagSave;
        flags.push({ termId: FIRST, langTarget: 'he', body });
        return Response.json({
          termId: FIRST,
          lang: 'en',
          dir: 'ltr',
          text: TEXT,
          langTarget: 'he',
          note: body.note || null,
          createdAt: 1,
        });
      },
      [`GET /api/admin/terms/${FIRST}`]: () => Response.json(TERM),
      [`PUT /api/admin/terms/${FIRST}`]: (init) => {
        saves.push(JSON.parse(String(init?.body)));
        return Response.json({ ...TERM, text: `${TEXT} fixed`, version: 4 });
      },
      [`GET /api/admin/terms/${FIRST}/card`]: () => Response.json({ card }),
      'GET /api/admin/terms/lookup': () => Response.json({ term: null }),
    },
    user,
  );
  savePractice({
    cards: IDS.map((n) => makeCard(n)),
    state: PRACTICE,
    practiceToken: 'test-practice-token',
    savingEnabled: true,
    saves: {},
    selection: { sourceLang: 'en', targetLang: 'he', topicId: null, size: 5 },
    isGuest: false,
  });
  const router = createMemoryRouter(
    [
      { path: '/practice', element: <PracticePage /> },
      { path: '/', element: <p>home page</p> },
      { path: '/admin/terms/:id', element: <EditorStub /> },
    ],
    { initialEntries: ['/practice'] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { flags, saves, router };
}

const frontText = () => screen.getByTestId('front-text').textContent;
const side = () => screen.getByTestId('flip-card').getAttribute('data-side');
const progress = () => screen.getByTestId('progress').textContent;
/** Opens "Fix this card" and waits for the term to load in it. */
async function openFix() {
  fireEvent.click(await screen.findByTestId('fix-card'));
  const sheet = await screen.findByTestId('card-fix');
  await within(sheet).findByRole('textbox', { name: 'Text (front of the card)' });
  return within(sheet);
}

beforeEach(() => window.sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('Fix this card (D-281)', () => {
  it('learners see no ✎; admins see it on both faces', async () => {
    setup({ user: TEST_USER });
    await screen.findByTestId('front-text');
    // Let the session load.
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(document.querySelectorAll('[data-fix-card]')).toHaveLength(0);
  });

  it('Save fixes the term, and the card shows the fix in the same place of the practice', async () => {
    const { saves } = setup();
    fireEvent.keyDown(window, { key: 'a' }); // Know · ask again: card 2
    fireEvent.keyDown(window, { key: 'ArrowLeft' }); // back to card 1
    const before = progress();
    await screen.findByTestId('fix-card');
    expect(document.querySelectorAll('[data-fix-card]')).toHaveLength(2);

    const sheet = await openFix();
    // Only this card's fields: no tabs, topics or preview.
    expect(sheet.queryByRole('tablist')).toBeNull();
    expect(sheet.queryByRole('group', { name: 'Topics' })).toBeNull();
    fireEvent.change(sheet.getByRole('textbox', { name: 'Text (front of the card)' }), {
      target: { value: `${TEXT} fixed` },
    });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));

    // "Card saved" comes with the fixed card. The sheet alone can vanish sooner: it sits in a lazy
    // Suspense with no fallback, so waiting only for it read the card too early on a slow machine.
    await screen.findByText('Card saved');
    await waitFor(() => expect(screen.queryByTestId('card-fix')).toBeNull());
    expect(saves).toEqual([expect.objectContaining({ version: 3, text: `${TEXT} fixed` })]);
    expect(frontText()).toBe(`${TEXT} fixed`);
    expect(progress()).toBe(before);
    // Kept with the practice, so a refresh shows it too.
    const kept = loadPractice()?.cards.find((c) => c.termId === FIRST);
    expect(kept?.front.text).toBe(`${TEXT} fixed`);
    expect(kept?.direction.langTarget).toBe('he');
  });

  it('a card no longer playable stays as it was in this practice, and says so', async () => {
    setup({ card: null });
    const sheet = await openFix();
    fireEvent.change(sheet.getByRole('textbox', { name: 'Text (front of the card)' }), {
      target: { value: `${TEXT} fixed` },
    });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/no longer playable/)).toBeInTheDocument();
    expect(frontText()).toBe(TEXT);
  });

  it('the practice waits while it is open: keys do nothing', async () => {
    setup();
    await openFix();
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(side()).toBe('front');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('card-fix')).toBeNull());
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(side()).toBe('back');
  });

  it('Full editor opens in the same window, and "Back to the practice" returns to the same card, as it is now (D-284)', async () => {
    const { router } = setup();
    fireEvent.keyDown(window, { key: 'a' }); // Know · ask again: card 2
    fireEvent.keyDown(window, { key: 'ArrowLeft' }); // back to card 1
    const before = progress();
    const sheet = await openFix();
    const link = sheet.getByRole('link', { name: 'Full editor' });
    expect(link).not.toHaveAttribute('target');
    fireEvent.click(link);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/terms/${FIRST}`));
    expect(router.state.location.search).toBe('?view=he');
    // The practice is kept meanwhile.
    expect(loadPractice()?.state.index).toBe(PRACTICE.index);
    fireEvent.click(await screen.findByRole('button', { name: 'Back to the practice' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/practice'));
    expect(progress()).toBe(before);
    // Saved in the editor or not, the card shows as it is now.
    await waitFor(() => expect(frontText()).toBe(`${TEXT} fixed`));
  });

  it('Full editor with unsaved changes asks first', async () => {
    const { router } = setup();
    const sheet = await openFix();
    fireEvent.change(sheet.getByRole('textbox', { name: 'Text (front of the card)' }), {
      target: { value: `${TEXT} typo` },
    });
    fireEvent.click(sheet.getByRole('link', { name: 'Full editor' }));
    const question = await screen.findByRole('dialog', { name: 'Close without saving?' });
    expect(router.state.location.pathname).toBe('/practice');
    fireEvent.click(within(question).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/admin/terms/${FIRST}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to the practice' }));
    await screen.findByTestId('fix-card');
  });

  it('closing with unsaved changes asks first', async () => {
    setup();
    const sheet = await openFix();
    fireEvent.change(sheet.getByRole('textbox', { name: 'Text (front of the card)' }), {
      target: { value: `${TEXT} typo` },
    });
    fireEvent.click(sheet.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Close without saving?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('card-fix')).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Close' }));
    const question = await screen.findByRole('dialog', { name: 'Close without saving?' });
    fireEvent.click(within(question).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('card-fix')).toBeNull());
    expect(frontText()).toBe(TEXT);
  });

  it('Flag for later keeps the card with a note; opened again, it shows the note', async () => {
    const { flags } = setup();
    const sheet = await openFix();
    fireEvent.click(sheet.getByRole('button', { name: 'Flag for later' }));
    fireEvent.change(sheet.getByLabelText('What to fix (optional)'), {
      target: { value: 'second hint is unclear' },
    });
    fireEvent.click(sheet.getByRole('button', { name: 'Flag' }));
    await waitFor(() => expect(screen.queryByTestId('card-fix')).toBeNull());
    expect(flags.map((f) => f.body)).toEqual([{ note: 'second hint is unclear' }]);
    expect(await screen.findByText('Flagged · 1 to fix')).toBeInTheDocument();

    const again = await openFix();
    expect(await again.findByTestId('flag-note')).toHaveTextContent('second hint is unclear');
  });
});
