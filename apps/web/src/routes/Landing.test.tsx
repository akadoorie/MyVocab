import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { homeFor } from '../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../test/render';
import { Landing } from './Landing';
import { Layout } from './Layout';
import { page } from '../features/admin/admin-api';

afterEach(() => vi.restoreAllMocks());

const routes = [{ path: '/', Component: Landing }];

describe('Landing: back from a failed sign-in (FR-L56)', () => {
  it('a refused account sees a lasting, neutral notice; the address is cleaned', async () => {
    mockFetch({}, null);
    const { router } = renderRoutes(routes, ['/?signin=refused']);
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      'We couldn’t sign you in with this Google account. You can keep learning as a guest.',
    );
    expect(notice.textContent).not.toMatch(/ban/i);
    expect(router.state.location.search).toBe('');
    // The automatic guest toast is held back so it doesn't contradict the notice.
    await new Promise((r) => setTimeout(r, 50)); // after the address was cleaned
    expect(document.querySelector('.amount-tip')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('any other failure asks to try again', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/?signin=error']);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in didn’t complete. Please try again.',
    );
  });

  it('shows nothing on a normal visit', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Landing: the page can’t load (D-092)', () => {
  it('after the automatic reloads, says so with Try again, not "refresh the page"', async () => {
    window.sessionStorage.setItem('myvocab.autoReload', JSON.stringify({ n: 3, at: Date.now() }));
    try {
      mockFetch({ 'GET /api/home': () => new Response('', { status: 500 }) }, null);
      renderRoutes(routes, ['/']);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Something went wrong.');
      expect(alert.textContent).not.toMatch(/refresh/i);
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    } finally {
      window.sessionStorage.removeItem('myvocab.autoReload');
    }
  });
});

describe('Landing: the daily database limit (D-304)', () => {
  it('says when it works again, at once and without reloading the page', async () => {
    const resetsAt = Date.now() + 90 * 60_000;
    mockFetch(
      {
        'GET /api/home': () =>
          Response.json(
            {
              error: {
                code: 'DAILY_LIMIT',
                message: 'Today’s database limit is used up.',
                details: { limit: 'reads', resetsAt },
              },
            },
            { status: 503 },
          ),
      },
      null,
    );
    renderRoutes(routes, ['/']);
    const alert = await screen.findByRole('alert');
    const time = new Date(resetsAt).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(alert).toHaveTextContent(
      `FlipGloss has reached today’s limit. It will work again at ${time}.`,
    );
    expect(alert).not.toHaveTextContent('Refreshing');
    // No automatic reload was set up: it can't help before the limit resets.
    await new Promise((r) => setTimeout(r, 1200));
    expect(window.sessionStorage.getItem('myvocab.autoReload')).toBeNull();
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

/** The three answer buttons, in their order, with what each does. */
const answers = () =>
  within(screen.getByRole('region', { name: 'For each card, tap one of the buttons:' }))
    .getAllByRole('listitem')
    .map((li) => [
      li.querySelector('.mini-btn')?.textContent,
      li.querySelector('[data-shown]')?.textContent,
      li.querySelector('.is-locked') !== null,
    ]);

describe('Landing: a guest', () => {
  it('left alone on its back for 20 s, the example card turns to its front (D-255)', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const card = await screen.findByTestId('demo-card');
    vi.useFakeTimers();
    try {
      const pass = (seconds: number) => act(() => void vi.advanceTimersByTime(seconds * 1000));
      fireEvent.click(card);
      pass(19);
      expect(card).toHaveAttribute('data-side', 'back');
      // A touch, a key or a scroll anywhere starts the wait again.
      for (const touch of [fireEvent.pointerDown, fireEvent.keyDown, fireEvent.scroll]) {
        touch(document.body);
        pass(19);
        expect(card).toHaveAttribute('data-side', 'back');
      }
      pass(1);
      expect(card).toHaveAttribute('data-side', 'front');
      // The front stays, however long it is left.
      pass(120);
      expect(card).toHaveAttribute('data-side', 'front');
    } finally {
      vi.useRealTimers();
    }
  });

  it('can flip an example card, there and back', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const card = await screen.findByRole('button', {
      name: /gloss.*This side shows the term to learn/,
    });
    expect(card).toHaveAttribute('data-side', 'front');
    fireEvent.click(card);
    expect(card).toHaveAttribute('data-side', 'back');
    // Only the side that shows is read out.
    expect(card).toHaveAccessibleName(/פירוש; ברק.*This side shows its translation or gloss/);
    fireEvent.click(card);
    expect(card).toHaveAttribute('data-side', 'front');
  });

  it('sees the answer buttons in the practice’s order, the green one locked (D-042)', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    await screen.findByTestId('demo-card');
    expect(answers()).toEqual([
      ['I don’t know', 'Show in next round', false],
      ['I know', 'Show in future', false],
      ['I know', 'Never show again', true],
    ]);
    expect(screen.getByText('(Sign-in to enable)')).toBeInTheDocument();
  });

  it('sees the rounds shrink until nothing is left', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const rounds = await screen.findByRole('region', { name: 'After each round' });
    expect(
      within(rounds)
        .getAllByRole('listitem')
        .map((li) => li.querySelectorAll('.pile__card').length),
    ).toEqual([5, 3, 1, 1]);
    expect(rounds).toHaveTextContent('Round 3: 1 card');
    expect(rounds).toHaveTextContent('All known');
  });

  it('is told what signing in adds, saved cards too, and can sign in from there (FR-L9)', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const panel = await screen.findByRole('region', { name: 'Sign in to get more' });
    for (const gain of [
      'The terms you know are remembered',
      'All 50 terms, up to 50 cards at a time',
      'Save cards and practise only them',
    ])
      expect(within(panel).getByText(gain)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Sign-in with Google' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'How it works' })).toBeInTheDocument();
  });
});

describe('Landing: a learner', () => {
  it('finds "How it works" folded, and this device remembers it open', async () => {
    window.localStorage.clear();
    mockFetch({});
    renderRoutes(routes, ['/']);
    const fold = (await screen.findByText('How it works')).closest('details')!;
    expect(fold.open).toBe(false);
    expect(screen.queryByTestId('demo-card')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Sign in to get more' })).toBeNull();
    fold.open = true;
    fireEvent(fold, new Event('toggle'));
    expect(answers().map(([, , locked]) => locked)).toEqual([false, false, false]);
    cleanup();
    vi.restoreAllMocks();

    mockFetch({});
    renderRoutes(routes, ['/']);
    expect((await screen.findByText('How it works')).closest('details')!.open).toBe(true);
    window.localStorage.clear();
  });

  it('has links to the saved cards and the known terms, which lead back to Home', async () => {
    mockFetch({});
    const { router } = renderRoutes(
      [...routes, { path: '/saved', element: <p>saved page</p> }],
      ['/'],
    );
    expect(await screen.findByRole('link', { name: 'My known terms' })).toHaveAttribute(
      'href',
      '/known',
    );
    fireEvent.click(screen.getByRole('link', { name: 'My saved cards' }));
    expect(await screen.findByText('saved page')).toBeInTheDocument();
    expect(router.state.location.state).toEqual({ back: { page: 'home', path: '/' } });
  });
});

describe('Landing: registered users (D-036)', () => {
  /** The count comes with the home data (one request, PRD §12.1). */
  const count = (n: number, user: SessionUser | null) => ({
    'GET /api/home': () =>
      Response.json(homeFor(user, { registeredUsers: { count: n, showFrom: 100 } })),
  });

  it('shows "Registered users: N" under the slogan', async () => {
    mockFetch(count(1234, null), null);
    renderRoutes(routes, ['/']);
    const line = await screen.findByTestId('registered-users');
    expect(line).toHaveTextContent('Registered users: 1,234');
    expect(screen.getByText('1,234')).toHaveClass('text-hint'); // yellow, like the version
  });

  it('below the threshold, hides it from guests and learners but shows it to admins (D-082)', async () => {
    mockFetch(count(99, null), null);
    renderRoutes(routes, ['/']);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(screen.queryByTestId('registered-users')).toBeNull());
    cleanup();
    vi.restoreAllMocks();

    mockFetch(count(100, { ...TEST_USER }), { ...TEST_USER });
    renderRoutes(routes, ['/']);
    expect(await screen.findByTestId('registered-users')).toHaveTextContent(
      'Registered users: 100',
    );
    cleanup();
    vi.restoreAllMocks();

    const admin = { ...TEST_USER, role: 'admin' as const };
    mockFetch(count(0, admin), admin);
    renderRoutes(routes, ['/']);
    expect(await screen.findByTestId('registered-users')).toHaveTextContent('Registered users: 0');
  });
});

describe('the sound switch on Home', () => {
  it('sits beside the language switch and is shared with the practice', async () => {
    window.localStorage.clear();
    mockFetch({}, null);
    // The header belongs to the page frame (Layout), around the home page.
    renderRoutes(
      [{ path: '/', Component: Layout, children: [{ index: true, Component: Landing }] }],
      ['/'],
    );
    const sound = await screen.findByRole('button', { name: 'Sound' });
    expect(sound.nextElementSibling).toBe(screen.getByTestId('language-switch'));
    fireEvent.click(sound);
    expect(sound).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem('myvocab.sound.v1')).toBe('false');
  });
});

describe('the admins’ quick-term key on Home (D-274)', () => {
  const LANGUAGES = {
    languages: [
      {
        code: 'en',
        name: 'English',
        nativeName: 'English',
        nameHe: 'אנגלית',
        dir: 'ltr',
        script: 'Latn',
        isActive: true,
        labels: EMPTY_CARD_LABELS,
        sortOrder: 0,
      },
    ],
    directions: [],
  };
  const ADDED = {
    id: '55555555-5555-4555-8555-555555555555',
    lang: 'en',
    dir: 'ltr',
    text: 'fx-new',
    note: null,
    createdAt: 1,
    existingTerm: null,
  };

  it('is not there for guests and learners', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Add a quick term' })).toBeNull();
    cleanup();
    vi.restoreAllMocks();

    mockFetch({}, { ...TEST_USER });
    renderRoutes(routes, ['/']);
    await screen.findByRole('link', { name: 'My saved cards' });
    expect(screen.queryByRole('button', { name: 'Add a quick term' })).toBeNull();
  });

  it('opens the panel on Home; an add closes it and says how many wait', async () => {
    const admin = { ...TEST_USER, role: 'admin' as const };
    const posts: unknown[] = [];
    mockFetch(
      {
        'GET /api/admin/languages': () => Response.json(LANGUAGES),
        'GET /api/admin/quick-terms': () => Response.json({ quickTerms: posts.map(() => ADDED) }),
        'POST /api/admin/quick-terms': (init) => {
          posts.push(JSON.parse(String(init?.body)));
          return Response.json(ADDED, { status: 201 });
        },
      },
      admin,
    );
    renderRoutes(routes, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quick term' }));
    const dialog = await screen.findByRole('dialog', { name: 'Quick terms' });
    const text = await within(dialog).findByLabelText('Term');
    await waitFor(() => expect(text).toHaveFocus());
    fireEvent.change(text, { target: { value: 'fx-new' } });
    fireEvent.submit(text.closest('form')!);
    await waitFor(() => expect(posts).toEqual([{ lang: 'en', text: 'fx-new' }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('“fx-new” saved · 1 waiting')).toBeVisible();
  });

  it('the panel links to the list, and Escape closes it without adding', async () => {
    const admin = { ...TEST_USER, role: 'admin' as const };
    mockFetch(
      {
        'GET /api/admin/languages': () => Response.json(LANGUAGES),
        'GET /api/admin/quick-terms': () => Response.json({ quickTerms: [] }),
      },
      admin,
    );
    renderRoutes(routes, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quick term' }));
    const dialog = await screen.findByRole('dialog', { name: 'Quick terms' });
    expect(within(dialog).getByRole('link', { name: 'See all →' })).toHaveAttribute(
      'href',
      '/admin/quick-terms',
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('an expired admin sign-in (Cloudflare Access) goes to it, to come back with the panel open', async () => {
    const admin = { ...TEST_USER, role: 'admin' as const };
    window.sessionStorage.clear();
    const assign = vi.spyOn(page, 'assign').mockImplementation(() => {});
    // Access answers with its own page, not the admin API's JSON.
    const accessPage = () =>
      new Response('<html>sign in</html>', {
        status: 403,
        headers: { 'Content-Type': 'text/html' },
      });
    mockFetch(
      { 'GET /api/admin/languages': accessPage, 'GET /api/admin/quick-terms': accessPage },
      admin,
    );
    renderRoutes(routes, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quick term' }));
    const dialog = await screen.findByRole('dialog', { name: 'Quick terms' });
    expect(await within(dialog).findByText('Admin sign-in expired.')).toBeVisible();
    expect(within(dialog).getByText('Opening the Cloudflare sign-in…')).toBeVisible();
    expect(assign).toHaveBeenCalledWith('/admin/back-to-quick-term');
    expect(within(dialog).queryByLabelText('Term')).toBeNull();
    cleanup();

    // Within a minute it doesn't go again by itself (no loop): it offers the sign-in instead.
    assign.mockClear();
    renderRoutes(routes, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quick term' }));
    const again = await screen.findByRole('dialog', { name: 'Quick terms' });
    expect(await within(again).findByRole('link', { name: 'Sign in again' })).toHaveAttribute(
      'href',
      '/admin/back-to-quick-term',
    );
    expect(assign).not.toHaveBeenCalledWith('/admin/back-to-quick-term');
  });

  it('back from the sign-in, Home opens with the panel open and the address cleaned', async () => {
    const admin = { ...TEST_USER, role: 'admin' as const };
    mockFetch(
      {
        'GET /api/admin/languages': () => Response.json(LANGUAGES),
        'GET /api/admin/quick-terms': () => Response.json({ quickTerms: [] }),
      },
      admin,
    );
    const { router } = renderRoutes(routes, ['/?quickTerm=open']);
    const dialog = await screen.findByRole('dialog', { name: 'Quick terms' });
    expect(await within(dialog).findByLabelText('Term')).toBeVisible();
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('FlipGloss out of reach: says so, and Try again loads the form', async () => {
    const admin = { ...TEST_USER, role: 'admin' as const };
    let online = false;
    mockFetch(
      {
        'GET /api/admin/languages': () => {
          if (!online) throw new TypeError('Load failed');
          return Response.json(LANGUAGES);
        },
        'GET /api/admin/quick-terms': () => Response.json({ quickTerms: [] }),
      },
      admin,
    );
    renderRoutes(routes, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Add a quick term' }));
    const dialog = await screen.findByRole('dialog', { name: 'Quick terms' });
    expect(
      await within(dialog).findByText(
        'Couldn’t reach FlipGloss. Check your connection and try again.',
        {},
        { timeout: 3000 },
      ),
    ).toBeVisible();
    online = true;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByLabelText('Term')).toBeVisible();
  });
});
