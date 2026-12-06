import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@myvocab/contracts';
import { homeFor } from '../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../test/render';
import { Landing } from './Landing';
import { Layout } from './Layout';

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

describe('Landing: the Buttons guide under How it works (D-030)', () => {
  const guide = async () =>
    (await screen.findAllByRole('region', { name: 'Buttons' }))[0] as HTMLElement;

  it('explains the three answer buttons to a signed-in learner', async () => {
    mockFetch({});
    renderRoutes(routes, ['/']);
    const section = await guide();
    // The signed-in state loads first (until then the page shows the guest version).
    await waitFor(() =>
      expect(section).toHaveTextContent(
        "I know: Never show the term again. You can bring it back from 'My known terms'.",
      ),
    );
    expect(section).toHaveTextContent(
      'I know: Don’t show the term again in this practice; it shows up again in future practices.',
    );
    expect(section).toHaveTextContent(
      'I don’t know: Repeat the term later in this practice, until you know it.',
    );
    expect(section.querySelector('.is-locked')).toBeNull();
  });

  it('shows guests the green button locked, with "(Sign-in to enable)" (D-042)', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const section = await guide();
    expect(section).toHaveTextContent(
      "I know: Never show the term again. You can bring it back from 'My known terms'. (Sign-in to enable)",
    );
    expect(section).toHaveTextContent(
      'I know: Don’t show the term again in this practice; it shows up again in future practices.',
    );
    expect(section).not.toHaveTextContent('sign-in to use');
    expect(section.querySelector('.mini-btn--know.is-locked')).not.toBeNull();
    expect(section.querySelectorAll('.mini-btn__lock')).toHaveLength(1);
    expect(section.querySelector('.mini-btn--again.is-locked')).toBeNull();
    // "Sign-in to enable" is one link that starts sign-in (D-043, D-071).
    expect(within(section).getByRole('button', { name: 'Sign-in to enable' })).toBeInTheDocument();
  });
});

describe('Landing: guest sign-in banner (FR-L9, D-033)', () => {
  it('shows guests the glowing banner whose first words start sign-in', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    const link = await screen.findByRole('button', { name: 'Sign-in with Google' });
    const banner = link.closest('p');
    expect(banner).toHaveClass('sign-in-glow');
    expect(banner).toHaveTextContent(
      'Sign-in with Google to remember the words you already know, choose different topics and bigger practices.',
    );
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

describe('Landing: the idle note (D-137)', () => {
  it('says after how many minutes an idle practice ends (from the settings), and that the marks are kept', async () => {
    mockFetch({}, null);
    renderRoutes(routes, ['/']);
    expect(
      (
        await screen.findAllByText(
          'If a practice is left idle for 60 minutes, it ends and you’re taken back to Home; what you marked is kept.',
        )
      ).length,
    ).toBeGreaterThan(0);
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
