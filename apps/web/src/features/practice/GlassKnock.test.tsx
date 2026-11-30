import { render } from '@testing-library/react';
import { createRef } from 'react';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { GlassKnock, unlockKnockSound } from './GlassKnock';

// A stand-in for the browser's audio: counts contexts and the tones the knock schedules.
const made = { contexts: 0, oscillators: 0 };
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  constructor() {
    made.contexts++;
  }
  resume() {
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

const knock = () =>
  render(<GlassKnock card={createRef<HTMLElement>()} animate={false} onDone={() => undefined} />);

describe('the knock’s sound (iPhones need a tap first)', () => {
  it('stays silent until a tap has unlocked the sound', () => {
    knock().unmount();
    expect(made).toEqual({ contexts: 0, oscillators: 0 });
  });

  it('after a tap, the knock plays its three taps (two tones each) on that same context', () => {
    unlockKnockSound();
    knock().unmount();
    expect(made).toEqual({ contexts: 1, oscillators: 6 });
  });
});
