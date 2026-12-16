import type { HomeResponse } from '@myvocab/contracts';
import type { StartChoices } from '@myvocab/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toast';
import { makeCard, META } from '../../test/fixtures';
import { loadPractice } from '../practice/practice-storage';
import { StartCard } from './StartCard';
import { guestLimitMessage } from './useStartPractice';

const guest = { user: null, isGuest: true, loading: false };
const learner = {
  user: {
    id: 'u',
    name: 'U',
    email: 'u@example.test',
    image: null,
    role: 'user' as const,
    isOwner: false,
  },
  isGuest: false,
  loading: false,
};
const admin = { ...learner, user: { ...learner.user, role: 'admin' as 'user' } };

type Counts = {
  all: number;
  sample: number;
  saved?: number | null;
  topics: Record<string, number>;
};
/** One count for everything unless `counts` says otherwise (D-064). */
const countsOf = (n: number, counts: Partial<Counts> = {}): Counts => ({
  all: n,
  sample: n,
  topics: { '1': n },
  ...counts,
});
/** The default direction's counts come with the home data (set by mockApi). */
let homeCounts: Counts = countsOf(6);

/** A practice start response, as the server sends it (the direction once). */
const practiceResponse = (cards: ReturnType<typeof makeCard>[]) => ({
  requested: 5,
  returned: cards.length,
  direction: { langSource: 'en', langTarget: 'he', sourceDir: 'ltr', targetDir: 'rtl' },
  practiceToken: null,
  cards: cards.map(({ direction: _direction, ...card }) => card),
});

function mockApi(cards = [makeCard(1), makeCard(2)], available = 6, counts?: Partial<Counts>) {
  homeCounts = countsOf(available, counts);
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith('/api/practices/counts')) {
      return Response.json({ saved: null, ...countsOf(available, counts) });
    }
    if (url === '/api/practices' && init?.method === 'POST') {
      return Response.json(practiceResponse(cards));
    }
    return Response.json({ error: { code: 'NOT_FOUND', message: 'x' } }, { status: 404 });
  });
}

function setup(
  session: typeof guest | typeof learner = guest,
  over: Partial<HomeResponse> = {},
  selection?: StartChoices,
) {
  const meta = {
    ...META,
    ...over,
    user: session.user,
    counts: { saved: session.user ? 0 : null, ...homeCounts },
  };
  const router = createMemoryRouter(
    [
      {
        path: '/',
        element: <StartCard meta={meta} session={session} initialSelection={selection} />,
      },
      { path: '/practice', element: <p>practice page</p> },
    ],
    { initialEntries: ['/'] },
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}

const field = (label: string) =>
  screen.getByLabelText(label, { exact: true }).closest('[data-default]');
const direction = () => screen.getByLabelText<HTMLSelectElement>('Direction', { exact: true });
const TOAST = 'Sign-in to change';
/** The line beside the large number: "of 1,240 new", "all that’s left" (D-285). */
const availableLine = () => screen.queryByTestId('count-line')?.textContent || undefined;
/** The large number: the cards the practice will deal (D-285). */
const dealt = () => screen.getByTestId('dealt').textContent;
const fewer = () => screen.getByRole('button', { name: 'Fewer cards' });
const more = () => screen.getByRole('button', { name: 'More cards' });
/** The chosen amount, between − and +. */
const amount = () =>
  within(screen.getByRole('group', { name: 'Cards per practice' })).getByRole('status').textContent;
const deckEdges = () => document.querySelectorAll('.deck__edge[data-in="true"]').length;
/** The toast's text is split: a "Sign-in" link, then the rest of the sentence (D-043). */
const toastShown = () => screen.queryAllByRole('status').some((s) => s.textContent === TOAST);
/** The message covers the Cards per practice field, never a toast (D-044, D-070). */
const fieldTipShown = () => document.querySelector('.amount-tip')?.textContent === TOAST;
const shown = () => toastShown() || fieldTipShown();

beforeEach(() => {
  window.sessionStorage.clear();
  window.turnstile = {
    render: vi.fn((_el, opts) => {
      (window as unknown as { __cb: (t: string) => void }).__cb = opts.callback;
      return 'w1';
    }),
    execute: vi.fn(() => (window as unknown as { __cb: (t: string) => void }).__cb('test-token')),
    reset: vi.fn(),
    remove: vi.fn(),
  };
});
afterEach(() => vi.restoreAllMocks());

describe('StartCard', () => {
  it('a learner starts with every field in the default style and the available count', () => {
    mockApi(undefined, 1240);
    setup(learner);
    for (const label of ['Direction', 'Topic'])
      expect(field(label)).toHaveAttribute('data-default', 'true');
    expect(amount()).toBe('10');
    expect(availableLine()).toBe('of 1,240 new');
    expect(dealt()).toBe('10cards');
    expect(screen.queryByText('Reset to defaults')).not.toBeInTheDocument();
  });

  it('a guest sees no count, only what they get without signing in', () => {
    mockApi();
    setup();
    expect(availableLine()).toBeUndefined();
    expect(screen.getByText('5 sample cards now', { exact: false })).toBeInTheDocument();
    expect(document.querySelector('.deck')).toBeNull();
    // A changed direction can be taken back.
    fireEvent.change(direction(), { target: { value: 'he:en' } });
    fireEvent.click(screen.getByText('Reset to defaults'));
    expect(direction()).toHaveValue('en:he');
  });

  it('− and + step through the amounts, and the deck gets thicker with them', () => {
    mockApi(undefined, 100);
    setup(learner);
    expect(fewer()).toHaveAttribute('aria-disabled', 'true');
    const thin = deckEdges();
    fireEvent.click(fewer());
    expect(amount()).toBe('10');
    fireEvent.click(more());
    expect(amount()).toBe('20');
    expect(deckEdges()).toBe(thin + 1);
    for (let i = 0; i < 5; i++) fireEvent.click(more());
    expect(amount()).toBe('50');
    expect(more()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(fewer());
    expect(amount()).toBe('40');
  });

  it('+ stops at the available count (D-057)', () => {
    mockApi(undefined, 23);
    setup(learner);
    fireEvent.click(more());
    expect(amount()).toBe('20');
    expect(more()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(more());
    expect(amount()).toBe('20');
  });

  it('a chosen amount above a smaller count shows as the largest allowed one, and comes back (D-057)', () => {
    mockApi(undefined, 100, { topics: { '1': 6 } });
    setup(learner);
    for (let i = 0; i < 4; i++) fireEvent.click(more());
    const topic = screen.getByLabelText('Topic', { exact: true });
    fireEvent.change(topic, { target: { value: '1' } });
    expect(amount()).toBe('10');
    expect(more()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.change(topic, { target: { value: '' } });
    expect(amount()).toBe('50');
  });

  it('one list has every direction, translations before glosses (D-258)', () => {
    mockApi();
    setup(learner);
    const select = direction();
    expect(select).toHaveValue('en:he');
    expect([...select.options].map((o) => o.text)).toEqual([
      'English → Hebrew (trans.)',
      'Hebrew → English (trans.)',
      'English → English (gloss)',
      'Hebrew → Hebrew (gloss)',
    ]);
    fireEvent.change(select, { target: { value: 'he:en' } });
    expect(select).toHaveValue('he:en');
    expect(field('Direction')).toHaveAttribute('data-default', 'false');
  });

  it('switches a changed field to the selected style and offers a reset', () => {
    mockApi(undefined, 50);
    setup(learner);
    fireEvent.change(screen.getByLabelText('Topic', { exact: true }), { target: { value: '1' } });
    expect(field('Topic')).toHaveAttribute('data-default', 'false');
    fireEvent.click(more());
    fireEvent.click(screen.getByText('Reset to defaults'));
    expect(field('Topic')).toHaveAttribute('data-default', 'true');
    expect(amount()).toBe('10');
  });

  it('locks the guest amount at 5 and shows the sign-in message once per session and on tap', async () => {
    mockApi();
    setup();
    await waitFor(() => expect(fieldTipShown()).toBe(true));
    expect(toastShown()).toBe(false);
    // "Sign-in" is a link that starts sign-in; there is no separate button.
    expect(screen.getByRole('button', { name: 'Sign-in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign-in with Google' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More cards' })).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem('myvocab.guestAmountToast')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: /Cards per practice: 5/ }));
    expect(fieldTipShown()).toBe(true);
  });

  it('does not show the guest toast automatically twice in a session', () => {
    window.sessionStorage.setItem('myvocab.guestAmountToast', '1');
    mockApi();
    setup();
    expect(shown()).toBe(false);
  });

  it('learners choose the amount and see no guest toast', () => {
    mockApi();
    setup(learner);
    expect(screen.getByRole('group', { name: 'Cards per practice' })).toBeInTheDocument();
    expect(shown()).toBe(false);
  });

  it('Start runs the bot check for guests, saves the practice and opens it', async () => {
    const fetchSpy = mockApi();
    const router = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/practice'));
    const post = fetchSpy.mock.calls.find(([u]) => u === '/api/practices');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      langSource: 'en',
      langTarget: 'he',
      selection: { kind: 'all' },
      turnstileToken: 'test-token',
    });
    expect(loadPractice()?.cards).toHaveLength(2);
    expect(router.state.location.state).toEqual({
      insufficient: { returned: 2, topic: 'sample' },
    });
  });

  it('a guest past the daily limit gets a clear message and Sign in (D-191)', async () => {
    const resetsAt = '2026-12-08T00:00:00.000Z';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
      String(input).startsWith('/api/practices/counts')
        ? Response.json(countsOf(6))
        : Response.json(
            {
              error: {
                code: 'RATE_LIMITED',
                message: 'Daily guest practice limit reached',
                details: { limit: 10, resetsAt },
              },
            },
            { status: 429 },
          ),
    );
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    // A guest sees our own words, at the introduction's size (D-118), with the time in their clock.
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'You’ve used today’s 10 free practices. Sign in for more practices, or come back',
    );
    const reset = new Date(resetsAt);
    const two = (n: number) => String(n).padStart(2, '0');
    expect(alert).toHaveTextContent(`after ${two(reset.getHours())}:${two(reset.getMinutes())}.`);
    expect(alert).toHaveClass('text-lg');
    // Sign in takes Start's place: Start would only be refused again.
    expect(screen.getByRole('button', { name: 'Sign-in with Google' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Start a practice' })).toBeNull();
  });

  it('only the directions that are on; a chosen one turned off gives way to the default (D-259)', () => {
    mockApi();
    const directions = META.directions.filter((d) => d.langSource !== 'he');
    const off = { sourceLang: 'he', targetLang: 'en', topicId: 1, size: 20 };
    setup(learner, { directions }, off);
    expect([...direction().options].map((o) => o.value)).toEqual(['en:he', 'en:en']);
    expect(direction()).toHaveValue('en:he');
    // The rest of the choices stay.
    expect(screen.getByLabelText('Topic', { exact: true })).toHaveValue('1');
  });

  it('a direction turned off while the page was open: says so, without trying again (D-259)', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json(
          { error: { code: 'CONFLICT', message: 'x', details: { reason: 'direction_off' } } },
          { status: 409 },
        ),
      );
    setup(learner);
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This direction isn’t available right now. Please choose another one.',
    );
    expect(fetchSpy.mock.calls.filter(([u]) => u === '/api/practices')).toHaveLength(1);
  });

  it('the daily-limit message says "later today" or "tomorrow" by the visitor’s own date', () => {
    const resetsAt = '2026-12-08T00:00:00.000Z';
    const reset = new Date(resetsAt);
    expect(guestLimitMessage({ limit: 10, resetsAt }, reset)).toContain(
      'come back later today after',
    );
    expect(
      guestLimitMessage({ limit: 10, resetsAt }, new Date(reset.getTime() - 2 * 86_400_000)),
    ).toContain('come back tomorrow after');
    expect(guestLimitMessage(undefined)).toBe(
      'You’ve used today’s free practices. Sign in for more practices, or come back tomorrow.',
    );
  });

  it('retries an unexpected failure: 1 s quietly, then twice "Refreshing in 2 seconds" (D-092)', async () => {
    let posts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('/api/practices/counts')) return Response.json(countsOf(6));
      if (url === '/api/practices' && init?.method === 'POST') {
        posts += 1;
        if (posts < 3) return Response.json({ error: { code: 'INTERNAL' } }, { status: 500 });
        return Response.json(practiceResponse([makeCard(1), makeCard(2)]));
      }
      return Response.json({ error: { code: 'NOT_FOUND', message: 'x' } }, { status: 404 });
    });
    const router = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    await waitFor(() => expect(posts).toBe(1));
    expect(screen.queryByRole('alert')).toBeNull(); // the first retry is quiet
    await waitFor(() => expect(posts).toBe(2), { timeout: 2000 });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong. Refreshing in 2 seconds.',
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/practice'), {
      timeout: 3000,
    });
    expect(posts).toBe(3);
  });

  it('after three retries, shows the error and stops (D-092)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let posts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('/api/practices/counts')) return Response.json(countsOf(6));
      if (url === '/api/practices' && init?.method === 'POST') posts += 1;
      return Response.json({ error: { code: 'INTERNAL' } }, { status: 500 });
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    await waitFor(() => expect(posts).toBe(1));
    await vi.advanceTimersByTimeAsync(5000);
    expect(posts).toBe(4);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong. Please refresh the page.',
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(posts).toBe(4); // no more tries
    vi.useRealTimers();
  });

  describe('the sample set (D-038)', () => {
    const topic = () => screen.getByLabelText('Topic', { exact: true }) as HTMLSelectElement;
    const option = (name: string) =>
      [...topic().options].find((o) => o.textContent?.trim() === name) as HTMLOptionElement;

    it('guests get the Sample set, with every other topic greyed out and locked', () => {
      mockApi();
      setup();
      expect(topic().value).toBe('sample');
      expect(option('Sample set').disabled).toBe(false);
      expect(option('All topics [6]').disabled).toBe(true);
      expect(option('Saved cards').disabled).toBe(true);
      expect(option('Home [6]').disabled).toBe(true);
    });

    it('learners see no Sample set option', () => {
      mockApi();
      setup(learner);
      expect(option('Sample set')).toBeUndefined();
      expect(topic().value).toBe('');
    });

    it('admins can pick the Sample set, which the count and the practice use', async () => {
      const fetchSpy = mockApi(undefined, 9, { sample: 4 });
      const router = setup(admin);
      fireEvent.change(topic(), { target: { value: 'sample' } });
      expect(topic().value).toBe('sample');
      await waitFor(() => expect(availableLine()).toBe('all that’s left'));
      expect(dealt()).toBe('4cards');
      fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/practice'));
      const post = fetchSpy.mock.calls.find(([u]) => u === '/api/practices');
      expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
        selection: { kind: 'all' },
        sample: true,
      });
      expect(loadPractice()?.selection.sample).toBe(true);
    });
  });

  it('shows each option’s count and greys out a topic with none left (D-064)', async () => {
    mockApi(undefined, 9, { sample: 4, topics: {} });
    setup(admin);
    const topic = screen.getByLabelText('Topic', { exact: true }) as HTMLSelectElement;
    await waitFor(() =>
      expect([...topic.options].map((o) => o.textContent)).toEqual([
        'Sample set [4]',
        'All topics', // chosen: its count is the line above
        'Saved cards [0]',
        'Home [0]',
      ]),
    );
    expect(availableLine()).toBe('all that’s left');
    expect(dealt()).toBe('9cards');
    expect([...topic.options].map((o) => o.disabled)).toEqual([false, false, false, true]);
    fireEvent.change(topic, { target: { value: 'sample' } });
    expect([...topic.options].slice(0, 2).map((o) => o.textContent)).toEqual([
      'Sample set',
      'All topics [9]',
    ]);
  });

  it('the default direction’s counts come with the home data; another direction asks once (D-064)', async () => {
    const fetchSpy = mockApi(undefined, 9, { topics: { '1': 3 } });
    setup(learner);
    const calls = () =>
      fetchSpy.mock.calls.filter(([u]) => String(u).startsWith('/api/practices/counts'));
    await waitFor(() => expect(availableLine()).toBe('all that’s left'));
    fireEvent.change(screen.getByLabelText('Topic', { exact: true }), { target: { value: '1' } });
    expect(dealt()).toBe('3cards');
    expect(calls()).toHaveLength(0);
    fireEvent.change(direction(), { target: { value: 'he:en' } });
    await waitFor(() => expect(calls()).toHaveLength(1));
    expect(String(calls()[0]![0])).toBe('/api/practices/counts?langSource=he&langTarget=en');
  });

  it('learners can practise their saved cards; the count and the request use them (FR-L85)', async () => {
    const fetchSpy = mockApi(undefined, 9, { saved: 2 });
    const router = setup(learner);
    fireEvent.change(screen.getByLabelText('Topic', { exact: true }), {
      target: { value: 'saved' },
    });
    await waitFor(() => expect(availableLine()).toBe('all your saved cards'));
    expect(dealt()).toBe('2cards');
    fireEvent.click(screen.getByRole('button', { name: 'Start a practice' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/practice'));
    const post = fetchSpy.mock.calls.find(([u]) => u === '/api/practices');
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ selection: { kind: 'saved' } });
  });

  it('guests see the full counts on their locked topics, none on "Sample set" (D-064, D-065)', async () => {
    mockApi(undefined, 9, { sample: 5, topics: { '1': 4 } });
    setup();
    const topic = screen.getByLabelText('Topic', { exact: true }) as HTMLSelectElement;
    await waitFor(() =>
      expect([...topic.options].map((o) => o.textContent)).toEqual([
        'Sample set',
        'All topics [9]',
        'Saved cards',
        'Home [4]',
      ]),
    );
  });

  it('lists the topics under a line, apart from "All topics", all at the top level (D-062)', () => {
    mockApi();
    setup(learner);
    const topic = screen.getByLabelText('Topic', { exact: true }) as HTMLSelectElement;
    expect([...topic.children].map((c) => (c.tagName === 'HR' ? '---' : c.textContent))).toEqual([
      'All topics',
      'Saved cards [0]',
      '---',
      'Home [6]',
    ]);
    expect(topic.querySelector('optgroup')).toBeNull();
  });
});
