import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GlassKnock,
  KNOCK_AUDIO_WAIT_MS,
  KNOCK_START_DELAY_MS,
  KNOCK_TAPS_MS,
  KNOCK_TILT_MS,
  unlockKnockSound,
} from './GlassKnock';

// A stand-in for the browser's audio: counts contexts and the tones the knock schedules. `asleep`
// makes the context refuse to wake (a phone back from another app, before any tap).
const made = { contexts: 0, oscillators: 0, disconnected: 0 };
const audio = { asleep: false };
const contexts: FakeAudioContext[] = [];
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  constructor() {
    made.contexts++;
    contexts.push(this);
  }
  resume() {
    if (audio.asleep) return new Promise<void>(() => undefined); // never answers
    this.state = 'running';
    return Promise.resolve();
  }
  createBuffer() {
    return {};
  }
  createBufferSource() {
    return { buffer: null, connect: vi.fn(), start: vi.fn() };
  }
  createGain() {
    const node = {
      gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: () => node,
      disconnect: () => void made.disconnected++,
    };
    return node;
  }
  createOscillator() {
    made.oscillators++;
    const node = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: (n: unknown) => n,
      start: vi.fn(),
      stop: vi.fn(),
    };
    return node;
  }
}
vi.stubGlobal('AudioContext', FakeAudioContext);
afterAll(() => vi.unstubAllGlobals());

let visibility: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
const setVisible = (shown: boolean) =>
  act(() => {
    visibility = shown ? 'visible' : 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  });

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** The pause, two frames and a little more: the knock has started by then when it can. */
const START_MS = KNOCK_START_DELAY_MS + 100;

function knock(animate = true) {
  const card = createRef<HTMLDivElement>();
  const onDone = vi.fn();
  const view = render(
    <div ref={card}>
      <GlassKnock card={card} animate={animate} onDone={onDone} />
    </div>,
  );
  const shown = () => view.queryByTestId('glass-knock') !== null;
  return { ...view, onDone, shown };
}

beforeEach(() => {
  vi.useFakeTimers();
  made.oscillators = 0;
  made.disconnected = 0;
  audio.asleep = false;
  visibility = 'visible';
});
afterEach(() => vi.useRealTimers());

describe('the knock’s sound (iPhones need a tap first)', () => {
  it('stays silent until a tap has unlocked the sound; the knock is still seen', async () => {
    const k = knock();
    await advance(START_MS);
    expect(k.shown()).toBe(true);
    expect(made).toMatchObject({ contexts: 0, oscillators: 0 });
    k.unmount();
  });

  it('after a tap, the knock plays its three taps (two tones each) on that same context', async () => {
    unlockKnockSound();
    const k = knock();
    await advance(START_MS);
    expect(made).toMatchObject({ contexts: 1, oscillators: 6 });
    k.unmount();
  });
});

describe('sound and sight start together (D-176)', () => {
  it('neither starts before the pause; then both at once', async () => {
    unlockKnockSound();
    const k = knock();
    await advance(KNOCK_START_DELAY_MS - 50);
    expect(k.shown()).toBe(false);
    expect(made.oscillators).toBe(0);
    await advance(150);
    expect(k.shown()).toBe(true);
    expect(made.oscillators).toBe(6);
    await advance(KNOCK_TAPS_MS + KNOCK_TILT_MS);
    expect(k.onDone).toHaveBeenCalledOnce();
    k.unmount();
  });

  it('audio that won’t wake: the knock plays silent, and nothing is left to play later', async () => {
    unlockKnockSound();
    contexts[0]!.state = 'suspended';
    audio.asleep = true;
    const k = knock();
    await advance(START_MS);
    expect(k.shown()).toBe(false); // waiting for the audio, briefly
    await advance(KNOCK_AUDIO_WAIT_MS);
    expect(k.shown()).toBe(true);
    expect(made.oscillators).toBe(0); // nothing queued on the sleeping audio
    k.unmount();
  });

  it('audio that wakes: the knock waits for it, then both start', async () => {
    unlockKnockSound();
    contexts[0]!.state = 'suspended';
    const k = knock();
    await advance(START_MS);
    expect(k.shown()).toBe(true);
    expect(made.oscillators).toBe(6);
    k.unmount();
  });

  it('leaving mid-knock stops the sight and the sound, and the knock counts as done', async () => {
    unlockKnockSound();
    const k = knock();
    const box = k.container.firstElementChild!;
    await advance(START_MS + KNOCK_TAPS_MS);
    expect(box).toHaveClass('knock-tilt');
    setVisible(false);
    expect(box).not.toHaveClass('knock-tilt');
    expect(made.disconnected).toBe(3); // the taps' outputs: nothing more sounds
    expect(k.onDone).toHaveBeenCalledOnce();
    k.unmount();
  });

  it('leaving before it starts: nothing plays while away; on the return, it starts after the pause', async () => {
    unlockKnockSound();
    const k = knock(false);
    const box = k.container.firstElementChild!;
    await advance(KNOCK_START_DELAY_MS - 100);
    setVisible(false);
    await advance(START_MS);
    expect(box).not.toHaveClass('knock-glow');
    expect(made.oscillators).toBe(0);
    setVisible(true);
    await advance(KNOCK_START_DELAY_MS - 50);
    expect(box).not.toHaveClass('knock-glow');
    await advance(150);
    expect(box).toHaveClass('knock-glow');
    expect(made.oscillators).toBe(6);
    expect(k.onDone).not.toHaveBeenCalled();
    k.unmount();
  });
});
