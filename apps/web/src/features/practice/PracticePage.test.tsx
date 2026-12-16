import { createPractice } from '@myvocab/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toast';
import { en } from '../../strings.en';
import { he } from '../../strings.he';
import { fakeSpeech } from '../../test/fake-speech';
import { makeCard, termIdOf } from '../../test/fixtures';
import { mockFetch } from '../../test/render';
import { loadPractice, savePractice } from './practice-storage';
import { KNOCK_START_DELAY_MS } from './GlassKnock';
import { PracticePage, type KnownSink } from './PracticePage';
import { ProgressProvider } from './ProgressProvider';
import { unlockSound } from '../../lib/audio';

/** A stand-in for the browser's audio gain node. */
const fakeGain = () => ({
  gain: {
    value: 1,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  },
  connect: (n: unknown) => n,
  disconnect: vi.fn(),
});
/** The fanfares played (the only sound with its own wave): their output nodes. */
const fanfares: ReturnType<typeof fakeGain>[] = [];
let lastGain: ReturnType<typeof fakeGain> | null = null;
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
  createBuffer() {
    return { getChannelData: () => new Float32Array(1) };
  }
  createBufferSource() {
    return { buffer: null, connect: (n: unknown) => n, start: vi.fn(), stop: vi.fn() };
  }
  createBiquadFilter() {
    return {
      type: '',
      Q: { value: 1 },
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (n: unknown) => n,
    };
  }
  createGain() {
    lastGain = fakeGain();
    return lastGain;
  }
  createPeriodicWave() {
    fanfares.push(lastGain!);
    return {};
  }
  createOscillator() {
    return {
      type: 'sine',
      setPeriodicWave: vi.fn(),
      frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (n: unknown) => n,
      start: vi.fn(),
      stop: vi.fn(),
    };
  }
}

/** The browser's audio, unlocked as a tap would: how many fanfares played, and was the last stopped. */
function fakeFanfare() {
  fanfares.length = 0;
  vi.stubGlobal('AudioContext', FakeAudioContext);
  unlockSound();
  return {
    played: () => fanfares.length,
    stopped: () => fanfares.at(-1)!.disconnect.mock.calls.length > 0,
  };
}

const CARDS = [makeCard(1), makeCard(2), makeCard(3)];

function setup(
  sink?: KnownSink,
  {
    isGuest = true,
    routes = {},
    count = CARDS.length,
    continueSeconds,
    nextSeconds,
    knockMinutes,
    idleExitMinutes,
    withProgress = false,
    savingEnabled = true,
    fromHome = false,
  }: {
    isGuest?: boolean;
    routes?: Parameters<typeof mockFetch>[0];
    count?: number;
    continueSeconds?: number;
    nextSeconds?: number;
    knockMinutes?: number;
    idleExitMinutes?: number;
    /** The real progress store (signed-in learners), instead of no store. */
    withProgress?: boolean;
    savingEnabled?: boolean;
    /** Opened from Home, so a Back has somewhere to go. */
    fromHome?: boolean;
  } = {},
) {
  // /api/home answers with the test settings and a signed-in learner.
  const fetchSpy = mockFetch(routes);
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  savePractice({
    cards: ids.map((n) => makeCard(n)),
    state: createPractice(ids.map(termIdOf), 42),
    practiceToken: isGuest ? null : 'test-practice-token',
    savingEnabled,
    saves: {},
    selection: { sourceLang: 'en', targetLang: 'he', topicId: null, size: 5 },
    isGuest,
    ...(continueSeconds === undefined ? {} : { continueSeconds }),
    ...(nextSeconds === undefined ? {} : { nextSeconds }),
    ...(knockMinutes === undefined ? {} : { knockMinutes }),
    ...(idleExitMinutes === undefined ? {} : { idleExitMinutes }),
  });
  const router = createMemoryRouter(
    [
      {
        path: '/practice',
        element: withProgress ? (
          <ProgressProvider>
            <PracticePage />
          </ProgressProvider>
        ) : (
          <PracticePage {...(sink ? { knownSink: sink } : {})} />
        ),
      },
      { path: '/', element: <p>home page</p> },
    ],
    fromHome
      ? { initialEntries: ['/', '/practice'], initialIndex: 1 }
      : { initialEntries: ['/practice'] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return Object.assign(router, { fetchSpy });
}

/** A practice start response, as the server sends it (the direction once, PRD §12.1). */
function practiceResponse(cards: ReturnType<typeof makeCard>[], requested: number) {
  return {
    requested,
    returned: cards.length,
    direction: { langSource: 'en', langTarget: 'he', sourceDir: 'ltr', targetDir: 'rtl' },
    practiceToken: 'next-practice-token',
    cards: cards.map(({ direction: _direction, ...card }) => card),
  };
}

const btn = (name: string) => {
  const all = screen.getAllByRole('button', { name });
  return all[all.length - 1] as HTMLElement;
};
const progress = () => screen.getByTestId('progress').textContent;
const side = () => screen.getByTestId('flip-card').getAttribute('data-side');

beforeEach(() => window.sessionStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('PracticePage', () => {
  it('starts on the front with Next disabled and the decision buttons enabled', () => {
    setup();
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    expect(side()).toBe('front');
    expect(btn('Next')).toHaveAttribute('aria-disabled', 'true');
    for (const name of [
      'I know Show in future',
      'I don’t know Show in next round',
      'Tap to see hints', // the live cover over the hints on the card (D-047)
      'Flip',
    ])
      expect(btn(name)).not.toHaveAttribute('aria-disabled');
  });

  it('turns the page bounce off while practising and back on when leaving (D-134)', () => {
    const router = setup();
    expect(document.documentElement).toHaveClass('no-overscroll');
    act(() => void router.navigate('/'));
    expect(screen.getByText('home page')).toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass('no-overscroll');
  });

  it('the language switch is there throughout the loop: on the card and at the round break (D-122)', () => {
    setup();
    expect(screen.getByTestId('language-switch')).toBeInTheDocument();
    for (let i = 0; i < 3; i++) {
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
    }
    expect(screen.getByTestId('continue')).toBeInTheDocument(); // the round break
    expect(screen.getByTestId('language-switch')).toBeInTheDocument();
  });

  it('the round break shows the round path, played once per break, also after Back (D-177)', () => {
    window.localStorage.clear();
    setup();
    for (let i = 0; i < 3; i++) {
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
    }
    expect(screen.getByTestId('round-path')).toHaveTextContent('Round 1Round 2');
    expect(loadPractice()?.roundShown).toBe(1); // survives a refresh too
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    fireEvent.click(btn('Next'));
    expect(screen.getByTestId('round-path')).toBeInTheDocument();
    expect(loadPractice()?.roundShown).toBe(1);
  });

  it('L reads the English term on the face shown, front and back (D-184)', () => {
    const { spoken } = fakeSpeech();
    setup();
    const term = screen.getByTestId('front-text').textContent;
    fireEvent.keyDown(window, { key: 'l' });
    expect(spoken.map((u) => u.text)).toEqual([term]);
    fireEvent.click(btn('Flip'));
    fireEvent.keyDown(window, { key: 'ך', code: 'KeyL' }); // the same key in a Hebrew layout
    expect(spoken).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('the round bar: one segment per card, answers in their colours, the current one marked (D-115)', () => {
    setup();
    const segs = () => [...screen.getByTestId('round-bar').children];
    expect(screen.getByTestId('round-bar')).toHaveAttribute('aria-hidden', 'true');
    expect(segs()).toHaveLength(3);
    expect(segs()[0]).toHaveClass('is-current');
    fireEvent.click(btn('I know Show in future'));
    expect(segs()[0]).toHaveClass('is-knowAgain');
    expect(segs()[1]).toHaveClass('is-current');
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(segs()[1]).toHaveClass('is-dontKnow');
    // Changing an answer with Back changes its colour.
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(segs()[0]).toHaveClass('is-dontKnow');
  });

  it('a round of a single card has no round bar (D-132)', () => {
    setup();
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(screen.getByTestId('continue')); // round 2: one card
    expect(screen.queryByTestId('round-bar')).not.toBeInTheDocument();
  });

  it('Don’t know flips to the back, keeps the layout, turns red off and Next pumps', () => {
    setup();
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(side()).toBe('back');
    // The answers stay in place; red is off, the Know stays on to change one's mind (D-109).
    expect(btn('I don’t know Show in next round')).toHaveAttribute('aria-disabled', 'true');
    expect(btn('I know Show in future')).not.toHaveAttribute('aria-disabled');
    // The guest's green one stays locked: off, but it can still explain itself (D-043).
    expect(btn('I know Never show again (sign-in to enable)')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getAllByRole('button', { name: 'Next' })).toHaveLength(1);
    expect(btn('Next')).toHaveClass('is-urgent');
    expect(btn('Next')).not.toHaveAttribute('aria-disabled');
    expect(document.activeElement).toBe(btn('Next'));
    // The "Clicked" chip shows at once, on both faces (D-104).
    expect(screen.getByTestId('answer-chip')).toHaveTextContent('Clicked: I don’t know');
    const chips = [...document.querySelectorAll('.answer-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(Array(2).fill('Clicked: I don’t know'));
    // On phones "Clicked:" is for screen readers only (D-253).
    expect(chips[0]!.querySelector('span')).toHaveClass('max-md:sr-only');
    // Tinted, and it pops in and tilts as on a card reached with Back (D-161).
    expect(screen.getByTestId('answer-chip')).toHaveClass('answer-chip', 'answer-chip--animated');
    // The hints cover is on the front only (the back shows the hints uncovered).
    expect(screen.queryByRole('button', { name: 'Tap to see hints' })).toBeNull();
    fireEvent.click(btn('Flip'));
    expect(btn('Tap to see hints')).toBeEnabled();
    // A red loop around the card (D-106); it goes with the card.
    expect(document.querySelector('.flip-card .dk-trace')).not.toBeNull();
    fireEvent.click(btn('Next'));
    expect(document.querySelector('.dk-trace')).toBeNull();
  });

  it('Don’t know with the back already up moves on at once: no Next, no countdown, no red loop (D-228)', () => {
    setup();
    fireEvent.click(btn('Flip'));
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(progress()).toBe('Round 1 · Card 2/3 · 0 known');
    expect(side()).toBe('front');
    expect(btn('Next')).toHaveAttribute('aria-disabled', 'true');
    expect(btn('Next')).toHaveTextContent(/^Next$/);
    expect(document.querySelector('.dk-trace')).toBeNull();
    expect(screen.getByTestId('round-bar').children[0]).toHaveClass('is-dontKnow');
    // Back to it: answered "I don't know", so Next moves on again.
    fireEvent.click(btn('Back'));
    expect(btn('I don’t know Show in next round')).toHaveAttribute('aria-disabled', 'true');
  });

  it('a tap on the cover reveals the hints, a tap on them covers them again; H too; the card stays put (D-047, D-078)', () => {
    setup();
    const front = () => screen.queryByTestId('front-hints');
    const hints = () => document.querySelector('.flip-card__front .hints-cover') as HTMLElement;
    const scroller = () => hints().querySelector('.hints-area__scroll') as HTMLElement;
    const tap = (x = 50, y = 50, dx = 0) => {
      fireEvent.pointerDown(scroller(), { clientX: x, clientY: y });
      fireEvent.click(scroller(), { clientX: x + dx, clientY: y });
    };
    expect(front()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hints' })).toBeNull(); // no Hints button
    fireEvent.click(btn('Tap to see hints'));
    expect(front()).not.toBeNull();
    expect(side()).toBe('front'); // revealing the hints doesn't flip the card
    expect(screen.queryByRole('button', { name: 'Tap to see hints' })).toBeNull();
    // A drag (the finger moved) or a tap right after scrolling keeps them open…
    tap(50, 50, 40);
    expect(front()).not.toBeNull();
    fireEvent.scroll(scroller());
    tap();
    expect(front()).not.toBeNull();
    // …a clean tap covers them again.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    tap();
    expect(btn('Tap to see hints')).toHaveAttribute('aria-expanded', 'false');
    expect(front()).toBeNull();
    // H toggles too, and "Hide hints" stays for the keyboard and screen readers.
    fireEvent.keyDown(window, { key: 'h' });
    expect(front()).not.toBeNull();
    fireEvent.click(btn('Hide hints'));
    expect(front()).toBeNull();
    // A tap on the card itself does nothing; only the Flip button turns it.
    fireEvent.click(screen.getByTestId('flip-card'));
    expect(side()).toBe('front');
  });

  it('Back brings a card back with its hints cover as it was left (D-048)', () => {
    setup();
    const front = () => screen.queryByTestId('front-hints');
    fireEvent.click(btn('Tap to see hints'));
    expect(front()).not.toBeNull();
    fireEvent.click(btn('I know Show in future'));
    expect(front()).toBeNull(); // the next card arrives covered
    fireEvent.click(btn('Back'));
    expect(progress()).toBe('Round 1 · Card 1/3 · 1 known');
    expect(front()).not.toBeNull(); // still open, as it was left
    expect(btn('Hide hints')).toBeInTheDocument();
  });

  it('Back shows the previous card front side up with its answer; Next steps forward again', () => {
    setup();
    expect(btn('Back')).toHaveAttribute('aria-disabled', 'true'); // first card of the round
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(side()).toBe('back');
    fireEvent.click(btn('Back'));
    expect(progress()).toBe('Round 1 · Card 1/3 · 1 known');
    expect(side()).toBe('front');
    // Reached with Back: the chip pops in, then tilts every 3s (D-108).
    expect(screen.getByTestId('answer-chip')).toHaveClass('answer-chip--animated');
    // A guest's Know is the orange one (D-042).
    // Short on screen; the orange one's caption is there for screen readers (D-049).
    expect(screen.getByTestId('answer-chip')).toHaveTextContent('Clicked: I know (show in future)');
    expect(screen.getByText('Card 1 of 3. Clicked: I know (show in future)')).toHaveClass(
      'sr-only',
    );
    expect(btn('Next')).not.toHaveAttribute('aria-disabled'); // answered, so Next skips ahead without answering again
    fireEvent.click(btn('Next'));
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
    expect(side()).toBe('front'); // even though it was showing its back when we left it
    expect(screen.getByTestId('answer-chip')).toHaveTextContent('Clicked: I don’t know');
    fireEvent.click(btn('Next'));
    expect(screen.queryByTestId('answer-chip')).not.toBeInTheDocument(); // not answered yet
    expect(btn('Next')).toHaveAttribute('aria-disabled', 'true');
  });

  it('changing an answer: Know → Don’t know unmarks it, Don’t know → Know marks it', () => {
    const sink = { onKnow: vi.fn(), onUnknow: vi.fn() };
    setup(sink, { isGuest: false });
    fireEvent.click(btn('I know Never show again'));
    expect(sink.onKnow).toHaveBeenCalledTimes(1);
    expect(sink.onKnow).toHaveBeenCalledWith(expect.objectContaining({ round: 1 }), 'he');
    fireEvent.click(btn('Back'));
    const before = screen.getByTestId('answer-chip');
    fireEvent.click(btn('I don’t know Show in next round'));
    expect(sink.onUnknow).toHaveBeenCalledTimes(1);
    // The changed answer's chip is a new one, so it pops in again, then tilts (D-161).
    const after = screen.getByTestId('answer-chip');
    expect(after).toHaveTextContent('Clicked: I don’t know');
    expect(after).not.toBe(before);
    expect(after).toHaveClass('answer-chip--animated');
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    expect(side()).toBe('back');
    fireEvent.click(btn('Next'));
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I know Never show again'));
    expect(sink.onKnow).toHaveBeenCalledTimes(2);
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
    // Know again on a card already known changes nothing in the queue.
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I know Never show again'));
    expect(sink.onKnow).toHaveBeenCalledTimes(2);
  });

  it('guests see all three answers, the green one locked; K does nothing, A works (D-042)', () => {
    setup();
    const know = btn('I know Never show again (sign-in to enable)');
    expect(know).toHaveAttribute('aria-disabled', 'true');
    expect(know).toHaveClass('lbtn--know', 'is-locked');
    expect(know).toHaveAttribute('title', 'Sign-in to enable');
    expect(know.querySelector('.lbtn__lock')).not.toBeNull();
    expect(btn('I know Show in future')).not.toHaveAttribute('aria-disabled');
    expect(btn('I know Show in future')).not.toHaveClass('is-locked');
    // The same captions as for signed-in learners.
    expect(screen.getByText('Never show again')).toBeInTheDocument();
    expect(screen.getByText('Show in future')).toBeInTheDocument();
    expect(screen.getByText('Show in next round')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k' });
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    fireEvent.keyDown(window, { key: 'a' });
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
  });

  it('tapping the locked green button (or K) shows "Sign-in required" over it for 1.5 seconds (D-043)', () => {
    vi.useFakeTimers();
    setup();
    const tip = () => document.querySelector('.locked-tip');
    expect(tip()).toBeNull();
    fireEvent.click(btn('I know Never show again (sign-in to enable)'));
    expect(tip()).toHaveTextContent('Sign-in required');
    expect(
      within(tip() as HTMLElement).getByRole('button', { name: 'Sign-in' }),
    ).toBeInTheDocument();
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known'); // nothing is marked
    act(() => vi.advanceTimersByTime(1400));
    expect(tip()).not.toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(tip()).toBeNull();
    fireEvent.keyDown(window, { key: 'k' });
    expect(tip()).toHaveTextContent('Sign-in required');
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
  });

  describe('the Flip hint (D-136)', () => {
    const hint = () => screen.queryByTestId('flip-hint');
    const learned = () => window.localStorage.getItem('myvocab.flipHint.learned');
    beforeEach(() => window.localStorage.removeItem('myvocab.flipHint.learned'));

    it('on a waiting card front: after 2.5 seconds, then again 6 seconds after each one ends', () => {
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(2400));
      expect(hint()).toBeNull();
      act(() => vi.advanceTimersByTime(100));
      expect(hint()).not.toBeNull();
      act(() => vi.advanceTimersByTime(3200)); // it ends by itself
      expect(hint()).toBeNull();
      act(() => vi.advanceTimersByTime(5900));
      expect(hint()).toBeNull();
      act(() => vi.advanceTimersByTime(100));
      expect(hint()).not.toBeNull();
    });

    it('any tap ends it and restarts the wait', () => {
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(2500));
      expect(hint()).not.toBeNull();
      fireEvent.pointerDown(document.body);
      expect(hint()).toBeNull();
    });

    it('a Flip (tap or F) ends it for good, also in a later practice', () => {
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(2500));
      expect(hint()).not.toBeNull();
      fireEvent.keyDown(window, { key: 'f' });
      expect(hint()).toBeNull();
      expect(learned()).toBe('1');
      fireEvent.keyDown(window, { key: 'f' }); // back to the front
      act(() => vi.advanceTimersByTime(20_000));
      expect(hint()).toBeNull();
      cleanup();
      setup();
      act(() => vi.advanceTimersByTime(20_000));
      expect(hint()).toBeNull();
    });

    it('"I don\'t know" doesn\'t count: the next card front still gets it', () => {
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      act(() => vi.advanceTimersByTime(5000));
      expect(hint()).toBeNull(); // the back is showing
      expect(learned()).toBeNull();
      fireEvent.click(btn('Next'));
      act(() => vi.advanceTimersByTime(2500));
      expect(hint()).not.toBeNull();
    });

    it('waits while the swipe hint shows, then comes', () => {
      vi.stubGlobal('matchMedia', (q: string) => ({
        matches: q.includes('pointer: coarse'),
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I know Show in future')); // card 2: Back opens up
      // Small steps, so the screen updates between timers as it does in a browser.
      const wait = (ms: number) => {
        for (let t = 0; t < ms; t += 100) act(() => vi.advanceTimersByTime(100));
      };
      wait(2600);
      expect(screen.queryByTestId('swipe-hint')).not.toBeNull();
      expect(hint()).toBeNull(); // its 2.5 seconds have passed, but the swipe hint is on
      wait(1000); // the swipe hint ends; the Flip hint's wait starts over
      expect(screen.queryByTestId('swipe-hint')).toBeNull();
      expect(hint()).toBeNull();
      wait(2500);
      expect(hint()).not.toBeNull();
      vi.unstubAllGlobals();
    });

    it('not on a card answered earlier (reached with Back)', () => {
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I know Show in future'));
      fireEvent.click(btn('Back'));
      act(() => vi.advanceTimersByTime(10_000));
      expect(hint()).toBeNull();
    });
  });

  describe('the swipe hint (D-135)', () => {
    /** A touch screen (phones, tablets); motion stays off so no other animation plays. */
    const touch = () =>
      vi.stubGlobal('matchMedia', (q: string) => ({
        matches: q.includes('pointer: coarse'),
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    const hint = () => screen.queryByTestId('swipe-hint');
    const seen = () => JSON.parse(window.localStorage.getItem('myvocab.swipeHint') ?? 'null');
    beforeEach(() => window.localStorage.removeItem('myvocab.swipeHint'));
    afterEach(() => vi.unstubAllGlobals());

    it('after "I don\'t know" on card 1 it shows the swipe to Next (left), once the card has settled', () => {
      touch();
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(2000));
      expect(hint()).toBeNull(); // card 1: neither Back nor Next yet
      fireEvent.click(btn('I don’t know Show in next round'));
      act(() => vi.advanceTimersByTime(800));
      expect(hint()).toBeNull();
      act(() => vi.advanceTimersByTime(100));
      expect(hint()).toHaveAttribute('data-dirs', 'left');
      expect(seen()).toMatchObject({ left: 1, right: 0 });
      // It ends by itself, and isn't shown again on this card.
      act(() => vi.advanceTimersByTime(3000));
      expect(hint()).toBeNull();
      act(() => vi.advanceTimersByTime(2000));
      expect(hint()).toBeNull();
      expect(seen()).toMatchObject({ left: 1 });
    });

    it('a Know on card 1 leads to card 2, where it shows the swipe to Back (right)', () => {
      touch();
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I know Show in future'));
      expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
      act(() => vi.advanceTimersByTime(900));
      expect(hint()).toHaveAttribute('data-dirs', 'right');
    });

    it('any touch ends it at once', () => {
      touch();
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      act(() => vi.advanceTimersByTime(900));
      expect(hint()).not.toBeNull();
      fireEvent.pointerDown(document.body);
      expect(hint()).toBeNull();
    });

    it('not after the direction was shown twice or learned by a swipe, and never without a touch screen', () => {
      touch();
      vi.useFakeTimers();
      window.localStorage.setItem(
        'myvocab.swipeHint',
        JSON.stringify({ left: 2, right: 0, leftLearned: false, rightLearned: true }),
      );
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      act(() => vi.advanceTimersByTime(2000));
      expect(hint()).toBeNull();
      fireEvent.click(btn('Next'));
      act(() => vi.advanceTimersByTime(2000));
      expect(hint()).toBeNull(); // card 2: Back is learned
    });

    it('never with a mouse', () => {
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      act(() => vi.advanceTimersByTime(2000));
      expect(hint()).toBeNull();
      expect(seen()).toBeNull();
    });
  });

  describe('the nudge (D-066)', () => {
    /** Motion allowed (no "reduce motion"), unless `reduce`. */
    const motion = (reduce = false) =>
      vi.stubGlobal('matchMedia', (q: string) => ({
        matches: q.includes('no-preference') ? !reduce : reduce,
        media: q,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    const nudging = (name: string) => btn(name).classList.contains('is-nudging');
    const answers = ['I know Show in future', 'I don’t know Show in next round'];
    afterEach(() => vi.unstubAllGlobals());

    it('on the first cards, the available answers pump shortly after each change; Back and Stop never', () => {
      motion();
      vi.useFakeTimers();
      setup();
      for (const name of answers) expect(nudging(name)).toBe(false);
      act(() => vi.advanceTimersByTime(300));
      for (const name of answers) expect(nudging(name)).toBe(true);
      for (const name of ['Back', 'Next']) expect(nudging(name)).toBe(false);
      act(() => vi.advanceTimersByTime(1700));
      for (const name of answers) expect(nudging(name)).toBe(false);
      // A flip is a change too.
      fireEvent.click(btn('Flip'));
      act(() => vi.advanceTimersByTime(300));
      expect(nudging(answers[0]!)).toBe(true);
    });

    it('after the first three cards of a round, only a pause of 4 seconds nudges', () => {
      motion();
      vi.useFakeTimers();
      setup(undefined, { count: 5 });
      for (let i = 0; i < 3; i++) {
        fireEvent.click(btn('I don’t know Show in next round'));
        fireEvent.click(btn('Next'));
      }
      expect(progress()).toBe('Round 1 · Card 4/5 · 0 known');
      act(() => vi.advanceTimersByTime(300));
      expect(nudging(answers[0]!)).toBe(false);
      act(() => vi.advanceTimersByTime(3700));
      expect(nudging(answers[0]!)).toBe(true);
    });

    it('while the user still waits, a soft shine repeats every 10 seconds (D-074)', () => {
      motion();
      vi.useFakeTimers();
      setup(undefined, { count: 5 });
      for (let i = 0; i < 3; i++) {
        fireEvent.click(btn('I don’t know Show in next round'));
        fireEvent.click(btn('Next'));
      }
      const shining = () => btn(answers[0]!).classList.contains('is-shining');
      act(() => vi.advanceTimersByTime(4000)); // the idle nudge: pump and shine
      expect(nudging(answers[0]!)).toBe(true);
      act(() => vi.advanceTimersByTime(1700));
      expect(nudging(answers[0]!)).toBe(false);
      act(() => vi.advanceTimersByTime(4300)); // 10 s: the shine alone
      expect(shining()).toBe(true);
      expect(nudging(answers[0]!)).toBe(false);
      act(() => vi.advanceTimersByTime(1700));
      expect(shining()).toBe(false);
      act(() => vi.advanceTimersByTime(8300)); // 20 s: again
      expect(shining()).toBe(true);
    });

    it('Flip shines with them only while the card was not flipped yet (D-074)', () => {
      motion();
      vi.useFakeTimers();
      setup(undefined, { count: 5 });
      fireEvent.click(btn('Flip')); // Flip used once: it stops pulsing for the practice
      fireEvent.click(btn('Flip')); // back to the front of the same card
      act(() => vi.advanceTimersByTime(4000));
      expect(btn('Flip').className).not.toMatch(/is-nudging|is-shining/);
      expect(nudging(answers[0]!)).toBe(true);
      // The next card: Flip untouched there, so it joins in.
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
      act(() => vi.advanceTimersByTime(300));
      expect(btn('Flip')).toHaveClass('is-nudging');
    });

    it('while Flip still pulses (never used), it shines with the others too (D-074)', () => {
      motion();
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(300));
      expect(btn('Flip')).toHaveClass('is-breathing', 'is-shining');
      expect(btn('Flip')).not.toHaveClass('is-nudging'); // no pump on top of the pulse
    });

    it('on a card reached with Back, Next keeps pumping and shines after the answers (D-084)', () => {
      motion();
      vi.useFakeTimers();
      setup(undefined, { count: 5 });
      expect(btn('Next')).not.toHaveClass('is-pumping'); // unanswered: Next is off
      fireEvent.click(btn('I don’t know Show in next round'));
      expect(btn('Next')).toHaveClass('is-urgent');
      expect(btn('Next')).not.toHaveClass('is-pumping'); // after Don't know: its own pump
      fireEvent.click(btn('Next'));
      fireEvent.click(btn('Back'));
      expect(btn('Next')).toHaveClass('is-pumping');
      expect(btn('Next')).not.toHaveClass('is-urgent');
      act(() => vi.advanceTimersByTime(300));
      expect(btn('Next')).toHaveClass('is-nudging', 'nudge-4');
      for (const name of answers) expect(nudging(name)).toBe(true); // the answers keep theirs
      // Next again, to the unanswered card: Next is off and still.
      fireEvent.click(btn('Next'));
      expect(btn('Next')).not.toHaveClass('is-pumping');
    });

    it('Flip pulses until it is first used, and stays still after a refresh', () => {
      motion();
      setup();
      const flip = () => btn('Flip');
      expect(flip()).toHaveClass('is-breathing');
      fireEvent.click(flip());
      expect(flip()).not.toHaveClass('is-breathing');
      expect(loadPractice()?.flipped).toBe(true);
    });

    it('between cards: Next slides the old card out left and the new one in from the right; Back the reverse (D-110)', () => {
      motion();
      setup();
      const wrapper = () => screen.getByTestId('flip-card').closest('.card-enter');
      const ghost = () => document.querySelector('.slide-ghost');
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
      expect(ghost()).toHaveClass('slide-ghost--left');
      expect(ghost()).toHaveAttribute('aria-hidden', 'true');
      expect(wrapper()).toHaveClass('card-enter--right');
      fireEvent.click(btn('Back'));
      expect(ghost()).toHaveClass('slide-ghost--right');
      expect(wrapper()).toHaveClass('card-enter--left');
      // A Know: its own animation takes the old card; the new one comes in from the right.
      fireEvent.click(btn('Next'));
      fireEvent.click(btn('I know Show in future'));
      expect(wrapper()).toHaveClass('card-enter--know');
    });

    it('Don’t know on the back slides the card out left like Next, showing its new answer (D-228)', () => {
      motion();
      setup();
      fireEvent.click(btn('Flip'));
      fireEvent.click(btn('I don’t know Show in next round'));
      const ghost = document.querySelector('.slide-ghost');
      expect(ghost).toHaveClass('slide-ghost--left');
      expect(ghost).toHaveTextContent('Clicked: I don’t know');
      expect(screen.getByTestId('flip-card').closest('.card-enter')).toHaveClass(
        'card-enter--right',
      );
    });

    it('between cards: no sliding copy with "reduce motion" (D-110)', () => {
      motion(true);
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
      expect(document.querySelector('.slide-ghost')).toBeNull();
    });

    it('the hints cover peeks and its finger taps every 5s until opened and closed once (D-121)', () => {
      motion();
      vi.useFakeTimers();
      setup();
      const finger = () => document.querySelector('.flip-card__front .hints-cover__finger');
      const peekCopy = () => document.querySelector('.flip-card__front .hints-cover__peek');
      expect(peekCopy()).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByTestId('front-hints')).toBeNull(); // the copy carries no test ids
      expect(finger()).not.toHaveClass('is-tapping');
      act(() => vi.advanceTimersByTime(7000));
      expect(finger()).toHaveClass('is-tapping');
      // Opened and covered again: no more hints for the rest of the practice.
      fireEvent.click(btn('Tap to see hints'));
      fireEvent.keyDown(window, { key: 'h' });
      expect(peekCopy()).toBeNull();
      fireEvent.click(btn('I know Show in future'));
      act(() => vi.advanceTimersByTime(8000));
      expect(peekCopy()).toBeNull();
      expect(finger()).not.toHaveClass('is-tapping');
    });

    it('nothing moves with "reduce motion"', () => {
      motion(true);
      vi.useFakeTimers();
      setup();
      act(() => vi.advanceTimersByTime(5000));
      for (const name of answers) expect(nudging(name)).toBe(false);
      expect(btn('Flip')).not.toHaveClass('is-breathing');
    });
  });

  it('signed-in: Know (forever), Know (ask again), Don’t know; ask again is never recorded', () => {
    const sink = { onKnow: vi.fn(), onUnknow: vi.fn() };
    setup(sink, { isGuest: false });
    const names = screen
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent)
      .filter((n) => /know/i.test(n ?? ''));
    expect(names).toEqual([
      'I know Never show again',
      'I know Show in future',
      'I don’t know Show in next round',
    ]);
    expect(btn('I know Show in future')).toHaveClass('lbtn--again');
    expect(btn('I know Show in future')).not.toHaveClass('is-locked');
    expect(screen.getByText('Never show again')).toBeInTheDocument();
    expect(screen.getByText('Show in future')).toBeInTheDocument();
    expect(screen.getByText('Show in next round')).toBeInTheDocument();

    fireEvent.click(btn('I know Show in future'));
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known'); // counts like Know in the practice
    expect(sink.onKnow).not.toHaveBeenCalled();
    expect(loadPractice()?.state.known[0]?.again).toBe(true); // a refresh keeps it
    fireEvent.click(btn('Back'));
    // Short on screen; the orange one's caption is there for screen readers (D-049).
    expect(screen.getByTestId('answer-chip')).toHaveTextContent('Clicked: I know (show in future)');
    expect(screen.getByText('Card 1 of 3. Clicked: I know (show in future)')).toHaveClass(
      'sr-only',
    );

    fireEvent.keyDown(window, { key: 'a' }); // the same answer: nothing changes
    expect(sink.onKnow).not.toHaveBeenCalled();
    expect(sink.onUnknow).not.toHaveBeenCalled();
  });

  it('signed-in: switching between the two Knows records and unrecords the word', () => {
    const sink = { onKnow: vi.fn(), onUnknow: vi.fn() };
    setup(sink, { isGuest: false });
    fireEvent.click(btn('I know Never show again'));
    expect(sink.onKnow).toHaveBeenCalledTimes(1);
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I know Show in future'));
    expect(sink.onUnknow).toHaveBeenCalledWith(sink.onKnow.mock.calls[0]![0].id, 'he');
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I know Never show again'));
    expect(sink.onKnow).toHaveBeenCalledTimes(2);
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('Back'));
    fireEvent.click(btn('I don’t know Show in next round')); // from ask again: nothing was recorded, nothing to undo
    expect(sink.onUnknow).toHaveBeenCalledTimes(2);
    expect(sink.onKnow).toHaveBeenCalledTimes(2);
  });

  it('← and → are Back and Next', () => {
    setup();
    fireEvent.keyDown(window, { key: 'a' });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(progress()).toBe('Round 1 · Card 1/3 · 1 known');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
  });

  it('Practice completed plays the fanfare (D-267); the sound switch turns it off and is remembered', () => {
    window.localStorage.clear();
    const audio = fakeFanfare();
    setup();
    for (let i = 0; i < 3; i++) fireEvent.click(btn('I know Show in future'));
    expect(audio.played()).toBe(1);
    // The switch sits in the summary's top bar, beside the language switch.
    const toggle = screen.getByRole('button', { name: 'Sound' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAttribute('title', 'Sound on');
    fireEvent.click(toggle);
    expect(audio.stopped()).toBe(true);
    expect(screen.getByRole('button', { name: 'Sound' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Sound' })).toHaveAttribute('title', 'Sound off');
    expect(window.localStorage.getItem('myvocab.sound.v1')).toBe('false');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('the practice header has the sound switch beside the language switch', () => {
    window.localStorage.clear();
    setup();
    const sound = screen.getByRole('button', { name: 'Sound' });
    expect(sound).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(sound);
    expect(window.localStorage.getItem('myvocab.sound.v1')).toBe('false');
    expect(sound.nextElementSibling).toBe(screen.getByTestId('language-switch'));
  });

  it('celebrates once: after Back and Next the summary returns without sound, crown still there', () => {
    window.localStorage.clear();
    const audio = fakeFanfare();
    setup();
    for (let i = 0; i < 3; i++) fireEvent.click(btn('I know Show in future'));
    expect(audio.played()).toBe(1);
    expect(screen.getByTestId('crown')).toBeInTheDocument(); // reduced motion here: no flight
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    expect(loadPractice()?.celebrated).toBe(true); // survives a refresh too
    fireEvent.click(btn('Next'));
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    expect(audio.played()).toBe(1);
    expect(screen.getByTestId('crown')).toBeInTheDocument();
    expect(screen.queryByTestId('confetti')).not.toBeInTheDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('celebrates again when a new round was started after the celebration', () => {
    window.localStorage.clear();
    const audio = fakeFanfare();
    setup();
    for (let i = 0; i < 3; i++) fireEvent.click(btn('I know Show in future'));
    expect(audio.played()).toBe(1);
    // Back, change the last card to Don't know, then Back to Know again: no new round, no repeat.
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Back')); // to card 2
    fireEvent.click(btn('Next')); // card 3 again, answered Don't know
    fireEvent.click(btn('I know Show in future')); // changed back: the practice is completed again
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    expect(audio.played()).toBe(1);
    // Now a real new round: Back, Don't know, Next → round break → Continue → Know → completed.
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(btn('I know Show in future'));
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    expect(audio.played()).toBe(2);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('the round break and the summary go back to the last card', () => {
    setup();
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I know Show in future'));
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    expect(progress()).toBe('Round 1 · Card 3/3 · 3 known');
    expect(loadPractice()).not.toBeNull(); // the practice is alive again
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to the last card/ }));
    expect(progress()).toBe('Round 1 · Card 3/3 · 2 known');
  });

  describe('Next counts down after “I don’t know” (D-069)', () => {
    const nextLabel = () => btn('Next').querySelector('.lbtn__label')?.textContent;
    const tick = (seconds: number) => {
      for (let i = 0; i < seconds; i++) act(() => vi.advanceTimersByTime(1000));
    };

    it('shows the seconds under Next and moves to the next card at 0', () => {
      vi.useFakeTimers();
      setup();
      expect(nextLabel()).toBe('Next');
      fireEvent.click(btn('I don’t know Show in next round'));
      expect(nextLabel()).toBe('Next · 10');
      expect(btn('Next')).toHaveAccessibleName('Next'); // the digits aren't read out
      tick(4);
      expect(nextLabel()).toBe('Next · 6');
      tick(6);
      expect(progress()).toBe('Round 1 · Card 2/3 · 0 known');
      expect(side()).toBe('front');
      expect(nextLabel()).toBe('Next'); // no countdown on the new card
    });

    it('any key, tap or scroll stops it for good', () => {
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.wheel(window);
      expect(nextLabel()).toBe('Next');
      tick(15);
      expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    });

    it('uses the length from the settings; 0 means no countdown', () => {
      vi.useFakeTimers();
      setup(undefined, { nextSeconds: 0 });
      fireEvent.click(btn('I don’t know Show in next round'));
      expect(nextLabel()).toBe('Next');
      tick(15);
      expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    });

    it('not on a card reached with Back', () => {
      vi.useFakeTimers();
      setup();
      fireEvent.click(btn('I know Show in future'));
      fireEvent.click(btn('Back'));
      expect(nextLabel()).toBe('Next');
      tick(15);
      expect(progress()).toBe('Round 1 · Card 1/3 · 1 known');
    });
  });

  describe('the break between rounds (D-067)', () => {
    const toBreak = (continueSeconds?: number) => {
      const router = setup(undefined, continueSeconds === undefined ? {} : { continueSeconds });
      fireEvent.click(btn('I know Show in future'));
      fireEvent.click(btn('I know Show in future'));
      fireEvent.click(btn('I don’t know Show in next round'));
      fireEvent.click(btn('Next'));
      expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
      return router;
    };
    const continueButton = () => screen.getByTestId('continue');
    // The visible label (the button also holds invisible copies that keep its width, D-128).
    const continueLabel = () => continueButton().querySelector('[data-shown]');
    const tick = (seconds: number) => {
      for (let i = 0; i < seconds; i++) act(() => vi.advanceTimersByTime(1000));
    };

    it('shows what was known, "to next round", and moves on by itself after 10 seconds', () => {
      vi.useFakeTimers();
      toBreak();
      expect(screen.getAllByText('You knew 2 of 3 — 1 to go.')[0]).toBeInTheDocument();
      expect(screen.getAllByText('to next round')[0]).toBeVisible();
      expect(continueLabel()).toHaveTextContent('Continue · 10');
      expect(continueButton()).toHaveAccessibleName('Continue'); // the digits aren't read out
      tick(3);
      expect(continueLabel()).toHaveTextContent('Continue · 7');
      tick(7);
      expect(progress()).toBe('Round 2 · Card 1/1 · 2 known');
    });

    it('uses the length from the settings; 0 means no countdown (D-068)', () => {
      vi.useFakeTimers();
      toBreak(0);
      expect(continueLabel()).toHaveTextContent(/^Continue$/);
      tick(15);
      expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
    });

    it('any key or tap stops the countdown for good', () => {
      vi.useFakeTimers();
      toBreak();
      fireEvent.keyDown(window, { key: 'x' });
      expect(continueLabel()).toHaveTextContent(/^Continue$/);
      tick(10);
      expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
    });

    it('a tap stops it too', () => {
      vi.useFakeTimers();
      toBreak();
      fireEvent.pointerDown(document.body);
      tick(10);
      expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
    });

    it('Home asks first, then ends the practice; Esc asks too', async () => {
      const router = toBreak();
      fireEvent.keyDown(window, { key: 'Escape' });
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveTextContent('This will stop the practice. Are you sure?');
      fireEvent.click(within(dialog).getByRole('button', { name: 'No' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      // Two Homes at the break: at the top (D-125) and in the middle; both ask first.
      const homes = screen.getAllByRole('button', { name: 'Home' });
      expect(homes).toHaveLength(2);
      fireEvent.click(homes[0]!);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'No' }));
      fireEvent.click(homes[1]!);
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes' }));
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
      expect(loadPractice()).toBeNull();
    });
  });

  it('supports keyboard shortcuts', () => {
    setup();
    fireEvent.keyDown(window, { key: 'h' });
    expect(screen.getByTestId('front-hints')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'f' });
    expect(side()).toBe('back');
    fireEvent.keyDown(window, { key: ' ' });
    expect(side()).toBe('front');
    fireEvent.keyDown(window, { key: 'd' });
    expect(side()).toBe('back');
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(progress()).toBe('Round 1 · Card 2/3 · 0 known');
    fireEvent.keyDown(window, { key: 'a' }); // a guest's Know (D-042)
    expect(progress()).toBe('Round 1 · Card 3/3 · 1 known');
  });

  it('reaches a round break, continues, and ends with a summary', () => {
    setup();
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    expect(screen.getByRole('heading', { name: 'Round 2 · 1 card left' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(progress()).toBe('Round 2 · Card 1/1 · 2 known');
    fireEvent.click(btn('I know Show in future'));
    const summary = screen
      .getByRole('heading', { name: 'Practice completed' })
      .closest('section') as HTMLElement;
    expect(within(summary).getByText('Already knew').nextSibling).toHaveTextContent('2');
    expect(within(summary).getByText('Learned here').nextSibling).toHaveTextContent('1');
    // The finished practice stays saved while the summary shows (a language switch re-mounts the
    // screen, D-123); Home clears it.
    expect(loadPractice()?.state.phase).toBe('finished');
    fireEvent.click(within(summary).getByRole('button', { name: 'Home' }));
    expect(loadPractice()).toBeNull();
  });

  it('Learned here and Already knew open their terms; a tap shows the meaning (D-178)', () => {
    setup();
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I know Show in future'));
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(btn('I know Show in future'));
    const tile = screen.getByRole('button', { name: 'Learned here: 1. Show the terms' });
    fireEvent.click(tile);
    const panel = screen.getByRole('dialog', { name: 'Learned here · 1' });
    // The cards come in a shuffled order: the one learned is whichever had the Don't know.
    const listed = within(panel).getByTestId('summary-terms').textContent ?? '';
    const n = /^sample-(\d)Round 2$/.exec(listed)?.[1];
    expect(n).toBeDefined();
    expect(within(panel).queryByTestId('summary-term-back')).toBeNull();
    const term = within(panel).getByRole('button', { name: new RegExp(`sample-${n}`) });
    fireEvent.click(term);
    expect(term).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel).getByTestId('summary-term-back')).toHaveTextContent(`מילה-${n}`);
    // The practice's keys don't act behind the panel: the left arrow is not a Back.
    fireEvent.keyDown(term, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    fireEvent.keyDown(term, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(tile).toHaveFocus();
    // Already knew: the round-1 terms, with no round chips.
    fireEvent.click(screen.getByRole('button', { name: 'Already knew: 2. Show the terms' }));
    const knew = screen.getByRole('dialog', { name: 'Already knew · 2' });
    expect(within(knew).getByTestId('summary-terms').textContent).toMatch(/^sample-\dsample-\d$/);
    expect(within(knew).getByTestId('summary-terms')).not.toHaveTextContent(`sample-${n}`);
    fireEvent.click(within(knew).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a count of 0 is not a button', () => {
    setup();
    for (let i = 0; i < 3; i++) fireEvent.click(btn('I know Show in future'));
    expect(screen.queryByRole('button', { name: /Learned here/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Already knew: 3. Show the terms' }),
    ).toBeInTheDocument();
  });

  describe('New practice on the summary (FR-L32)', () => {
    const finish = () => {
      // Signed-in learners have two Knows; the green one is recorded.
      for (let i = 0; i < 3; i++) fireEvent.click(btn('I know Never show again'));
      expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    };

    it('starts the next practice right away with the same choices', async () => {
      const posted: unknown[] = [];
      const router = setup(undefined, {
        isGuest: false,
        routes: {
          'POST /api/practices': (init) => {
            posted.push(JSON.parse(String(init?.body)));
            return Response.json(practiceResponse([makeCard(7), makeCard(8)], 5));
          },
        },
      });
      finish();
      const newPractice = screen.getByRole('button', { name: 'New practice' });
      await waitFor(() => expect(newPractice).toBeEnabled()); // once the settings have loaded
      fireEvent.click(newPractice);
      await waitFor(() => expect(progress()).toBe('Round 1 · Card 1/2 · 0 known'));
      expect(posted).toEqual([
        { langSource: 'en', langTarget: 'he', selection: { kind: 'all' }, size: 5 },
      ]);
      expect(router.state.location.pathname).toBe('/practice');
      expect(loadPractice()?.cards.map((c) => c.termId)).toEqual([termIdOf(7), termIdOf(8)]);
      expect(loadPractice()?.selection).toMatchObject({ sourceLang: 'en', targetLang: 'he' });
      // On the first card's top edge (not a toast), until the first answer.
      const notice = await screen.findByTestId('start-notice');
      expect(notice).toHaveTextContent('Only 2 new cards in All topics');
      expect(notice).toHaveAttribute('role', 'status');
      fireEvent.keyDown(window, { key: 'a' });
      await waitFor(() => expect(progress()).toBe('Round 1 · Card 2/2 · 1 known'));
      expect(screen.queryByTestId('start-notice')).toBeNull();
    });

    it('says so when no new cards are left, and Home still works', async () => {
      const router = setup(undefined, {
        isGuest: false,
        routes: {
          'POST /api/practices': () => Response.json(practiceResponse([], 5)),
        },
      });
      finish();
      const newPractice = screen.getByRole('button', { name: 'New practice' });
      await waitFor(() => expect(newPractice).toBeEnabled()); // once the settings have loaded
      fireEvent.click(newPractice);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'No new cards left for these choices. Go Home to pick others.',
      );
      // Two Homes on the summary: at the top (as in the practice header, D-124) and in the middle.
      const homes = screen.getAllByRole('button', { name: 'Home' });
      expect(homes).toHaveLength(2);
      fireEvent.click(homes[0]!);
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    });

    it('shows why it could not start (e.g. the daily limit)', async () => {
      setup(undefined, {
        isGuest: false,
        routes: {
          'POST /api/practices': () =>
            Response.json(
              { error: { code: 'RATE_LIMITED', message: 'limit', details: { remaining: 3 } } },
              { status: 429 },
            ),
        },
      });
      finish();
      const newPractice = screen.getByRole('button', { name: 'New practice' });
      await waitFor(() => expect(newPractice).toBeEnabled()); // once the settings have loaded
      fireEvent.click(newPractice);
      expect(await screen.findByRole('alert')).toHaveTextContent(/You can still get 3 cards today/);
      expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    });
  });

  it('saves progress so a refresh resumes; there is no Stop; Home and Esc ask, then clear it (D-072)', async () => {
    const router = setup();
    fireEvent.click(btn('I know Show in future'));
    expect(loadPractice()?.state.index).toBe(1);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    // Home asks first; No keeps the practice.
    const dialog = screen.getByRole('dialog', { name: 'Back to Home?' });
    expect(dialog).toHaveTextContent('This will stop the practice. Are you sure?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'No' }));
    expect(loadPractice()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' }); // Esc asks the same question
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes' }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(loadPractice()).toBeNull();
  });

  it('the Keyboard shortcuts popover lists the keys, and Esc closes it without stopping', () => {
    setup();
    const toggle = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Next / Continue')).toBeInTheDocument();
    // The arrows do the same in every language (D-096), and each list says so.
    for (const s of [en, he]) {
      const keys = Object.fromEntries(s.practice.shortcuts);
      expect([keys['←'], keys['→']]).toEqual([s.practice.back, s.practice.next]);
    }
    fireEvent.keyDown(toggle, { key: 'Escape' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(loadPractice()).not.toBeNull(); // still in the practice
  });

  it('Home asks first: No keeps the practice (shortcuts paused meanwhile), Yes stops it', async () => {
    const router = setup();
    fireEvent.click(screen.getByRole('button', { name: /Home/ }));
    const dialog = screen.getByRole('dialog', { name: 'Back to Home?' });
    expect(dialog).toHaveTextContent('This will stop the practice. Are you sure?');
    fireEvent.keyDown(window, { key: 'k' }); // ignored while the question is open
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    fireEvent.click(within(dialog).getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/practice');
    expect(loadPractice()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Home/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes' }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(loadPractice()).toBeNull();
  });

  it('redirects home when there is no practice to resume', async () => {
    const router = createMemoryRouter(
      [
        { path: '/practice', element: <PracticePage /> },
        { path: '/', element: <p>home page</p> },
      ],
      { initialEntries: ['/practice'] },
    );
    mockFetch({});
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('home page')).toBeInTheDocument();
  });
});

describe('saved cards and the one progress request (FR-L80, D-137)', () => {
  const progressCalls = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(
      ([u, init]) =>
        String(u) === '/api/me/practice-progress' && (init as RequestInit)?.method === 'POST',
    );
  const progressAnswer = () => Response.json({ known: 0, saved: [], savedLimit: 300 });

  beforeEach(() => window.localStorage.clear());
  /** The session (from the home data) has loaded, so the progress store exists. */
  const sessionLoaded = async (spy: { mock: { calls: unknown[][] } }) => {
    await waitFor(() => expect(spy.mock.calls.some(([u]) => String(u) === '/api/home')).toBe(true));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
  };

  it('the bookmark and S save the card; nothing is sent until the summary, then one request', async () => {
    const router = setup(undefined, {
      isGuest: false,
      withProgress: true,
      routes: { 'POST /api/me/practice-progress': progressAnswer },
    });
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'unsaved');
    fireEvent.click(screen.getByTestId('bookmark'));
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'saved');
    fireEvent.click(btn('I know Never show again'));
    fireEvent.keyDown(window, { key: 's' }); // the second card, by keyboard
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'saved');
    fireEvent.click(btn('I don’t know Show in next round'));
    fireEvent.click(btn('Next'));
    expect(progressCalls(router.fetchSpy)).toHaveLength(0); // nothing during the practice
    fireEvent.click(btn('I know Never show again'));
    fireEvent.click(screen.getByTestId('continue'));
    fireEvent.click(btn('I know Never show again'));
    expect(screen.getByRole('heading', { name: 'Practice completed' })).toBeInTheDocument();
    await sessionLoaded(router.fetchSpy);
    await waitFor(() => expect(progressCalls(router.fetchSpy)).toHaveLength(1));
    const body = JSON.parse(String((progressCalls(router.fetchSpy)[0]![1] as RequestInit).body));
    expect(body.practiceToken).toBe('test-practice-token');
    expect(body.known).toHaveLength(3);
    expect(body.saved).toHaveLength(2);
    expect(body.saved.every((s: { saved: boolean }) => s.saved)).toBe(true);
  });

  it('Home → Yes ends the practice and sends what was marked', async () => {
    const router = setup(undefined, {
      isGuest: false,
      withProgress: true,
      routes: { 'POST /api/me/practice-progress': progressAnswer },
    });
    fireEvent.click(btn('I know Never show again'));
    await sessionLoaded(router.fetchSpy);
    fireEvent.click(screen.getAllByRole('button', { name: 'Home' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(progressCalls(router.fetchSpy)).toHaveLength(1));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('guests see a lock that asks to sign in; a paused switch says so', async () => {
    setup(undefined, { isGuest: true });
    fireEvent.click(screen.getByTestId('bookmark'));
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'guest');
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('Sign-in required');
    cleanup();
    window.sessionStorage.clear();
    setup(undefined, { isGuest: false, savingEnabled: false });
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'paused');
    fireEvent.keyDown(window, { key: 's' });
    expect(
      screen.getByText('Saving cards is paused for now', { selector: '.bookmark-tip' }),
    ).toBeVisible();
  });
});

describe('the idle flow and the knock (D-137, D-138)', () => {
  const minutes = (n: number) => n * 60_000;
  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  /** A knock starts after a short pause and two drawn frames (D-176). */
  const knockStarts = () => advance(KNOCK_START_DELAY_MS + 100);
  /** With "reduce motion" (as in these tests) the knock is a glow pulse on the card's edge. */
  const knocking = () => document.querySelector('.knock-glow') !== null;
  /** One knock plays for about 1.8 s. */
  const KNOCK_MS = 2000;

  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });

  it('knocks every 2 minutes, never shows a message, and goes Home at 60 minutes keeping the marks', async () => {
    const router = setup(undefined, {
      isGuest: false,
      withProgress: true,
      routes: {
        'POST /api/me/practice-progress': () =>
          Response.json({ known: 1, unknown: 0, saved: [], savedLimit: 300 }),
      },
    });
    fireEvent.click(btn('I know Never show again'));
    await advance(1000); // the session (and with it the progress store) arrives
    for (const n of [2, 4, 6]) {
      await advance(minutes(n) - (n === 2 ? 1000 : minutes(n - 2) + KNOCK_MS) + 500);
      await knockStarts();
      expect(knocking()).toBe(true);
      await advance(KNOCK_MS);
      expect(knocking()).toBe(false); // once per knock time
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    await advance(minutes(60));
    expect(router.state.location.pathname).toBe('/');
    const sent = router.fetchSpy.mock.calls.filter(
      ([u]) => String(u) === '/api/me/practice-progress',
    );
    expect(sent).toHaveLength(1);
    expect(JSON.parse(String((sent[0]![1] as RequestInit).body)).known).toHaveLength(1);
  });

  it('a tap resets the count; automatic moves (the Next countdown) don’t', async () => {
    const router = setup(undefined, { isGuest: true, nextSeconds: 3 });
    fireEvent.click(btn('I don’t know Show in next round'));
    for (let i = 0; i < 4; i++) await advance(1000); // Next moves on by itself
    await advance(minutes(2));
    expect(progress()).toBe('Round 1 · Card 2/3 · 0 known');
    await knockStarts();
    expect(knocking()).toBe(true);
    await advance(KNOCK_MS);
    fireEvent.pointerDown(document.body);
    await advance(minutes(1));
    expect(knocking()).toBe(false); // 1 minute since the tap
    await advance(minutes(1) + 500);
    await knockStarts();
    expect(knocking()).toBe(true); // 2 minutes since the tap
    await advance(minutes(57));
    expect(router.state.location.pathname).toBe('/practice'); // 59 minutes since the tap: still here
    await advance(minutes(1));
    expect(router.state.location.pathname).toBe('/'); // 60 minutes since the tap
  });

  it('uses the times the practice started with; 0 means no knock', async () => {
    const router = setup(undefined, { isGuest: true, knockMinutes: 0, idleExitMinutes: 10 });
    await advance(minutes(9));
    expect(knocking()).toBe(false);
    await advance(minutes(1) + 1000);
    expect(router.state.location.pathname).toBe('/');
  });

  it('coming back after time away: one knock, or straight to Home past the exit time', async () => {
    const router = setup(undefined, { isGuest: true, knockMinutes: 2, idleExitMinutes: 20 });
    // Timers froze while the phone was locked: only the clock moved on.
    act(() => vi.setSystemTime(Date.now() + minutes(9)));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await knockStarts();
    expect(knocking()).toBe(true); // one knock for the missed ones
    await advance(KNOCK_MS);
    expect(knocking()).toBe(false);
    act(() => vi.setSystemTime(Date.now() + minutes(12)));
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(router.state.location.pathname).toBe('/');
  });
});

describe('a press on a button that is off nudges the ones that are on', () => {
  /** Motion allowed (the nudge is off for "reduce motion" and where it can't be told, as here). */
  function allowMotion() {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('no-preference'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  }
  afterEach(() => vi.unstubAllGlobals());

  it('Back on the first card: nothing happens, and the answers pump and shine; Back and Next join in', async () => {
    allowMotion();
    setup();
    fireEvent.click(btn('Back'));
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    // Only this nudge reaches Back (the usual one on the first cards covers the answers alone).
    await waitFor(() => expect(btn('Back')).toHaveClass('is-nudging', 'nudge-1'));
    // Left to right: Back first, Next last (CSS keeps the ones that are off still).
    expect(btn('I don’t know Show in next round')).toHaveClass('nudge-2');
    expect(btn('I know Show in future')).toHaveClass('nudge-3');
    expect(btn('Next')).toHaveClass('is-nudging', 'nudge-5');
    // Each with the white frame (D-166); the usual nudge has none.
    expect(btn('I know Show in future')).toHaveClass('is-framed');
  });

  it('the key of a button that is off does the same (→ for Next on a card not answered)', async () => {
    allowMotion();
    setup();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(progress()).toBe('Round 1 · Card 1/3 · 0 known');
    await waitFor(() => expect(btn('Back')).toHaveClass('is-nudging'));
  });

  it('with "reduce motion": nothing moves', async () => {
    setup(); // matchMedia can't tell here, so motion counts as off
    fireEvent.click(btn('Back'));
    await new Promise((r) => setTimeout(r, 50));
    expect(btn('Back')).not.toHaveClass('is-nudging');
  });
});

describe('a Back during a practice asks first, like Home (D-172)', () => {
  it('No stays on the practice; Yes ends it and goes Home', async () => {
    const router = setup(undefined, { fromHome: true });
    fireEvent.click(btn('I know Show in future'));
    // The iPhone's edge swipe, Android's Back and the browser's all arrive as a Back.
    act(() => void router.navigate(-1));
    const dialog = await screen.findByRole('dialog', { name: 'Back to Home?' });
    // Most likely an accidental edge swipe: No is the default (focused, Enter picks it, D-173).
    expect(within(dialog).getByRole('button', { name: 'No' })).toHaveFocus();
    fireEvent.click(within(dialog).getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(progress()).toBe('Round 1 · Card 2/3 · 1 known');
    expect(router.state.location.pathname).toBe('/practice');
    act(() => void router.navigate(-1));
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Back to Home?' })).getByRole('button', {
        name: 'Yes',
      }),
    );
    expect(await screen.findByText('home page')).toBeInTheDocument();
    expect(loadPractice()).toBeNull(); // ended, as Home → Yes ends it
  });

  it('Home most likely means it: Yes is the default there (D-173)', async () => {
    setup(undefined, { fromHome: true });
    fireEvent.click(btn('Home'));
    const dialog = await screen.findByRole('dialog', { name: 'Back to Home?' });
    expect(within(dialog).getByRole('button', { name: 'Yes' })).toHaveFocus();
  });
});
