import { act, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSoundOn } from '../../lib/sound';
import { unlockKnockSound } from './GlassKnock';
import {
  ROUND_PATH_DELAY_MS,
  ROUND_PATH_LINE_MS,
  ROUND_PATH_NEXT_MS,
  RoundPath,
} from './RoundPath';

// A stand-in for the browser's audio: counts the tones the round path schedules.
const made = { oscillators: 0 };
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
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
      connect: (n: unknown) => n ?? node,
      disconnect: vi.fn(),
    };
    return node;
  }
  createOscillator() {
    made.oscillators++;
    return {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: (n: unknown) => n,
      start: vi.fn(),
      stop: vi.fn(),
    };
  }
}
afterAll(() => vi.unstubAllGlobals());

function allowMotion(allowed: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: allowed && query.includes('no-preference'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const states = () =>
  Array.from(screen.getByTestId('round-path').querySelectorAll('[data-state]')).map((d) =>
    d.getAttribute('data-state'),
  );
const labels = () => screen.getByTestId('round-path').textContent;

beforeEach(() => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.useFakeTimers();
  made.oscillators = 0;
  setSoundOn(true);
  unlockKnockSound();
  allowMotion(true);
});
afterEach(() => vi.useRealTimers());

describe('the round path on the break (D-177)', () => {
  it('after round 1: two dots; the first gets its check after the pause, then the next one lights', () => {
    const onAnimated = vi.fn();
    render(<RoundPath round={1} animate onAnimated={onAnimated} />);
    expect(labels()).toBe('Round 1Round 2');
    expect(states()).toEqual(['open', 'open']);
    expect(onAnimated).toHaveBeenCalledOnce();
    advance(ROUND_PATH_DELAY_MS);
    expect(states()).toEqual(['done', 'open']);
    expect(screen.getByTestId('round-sparkles')).toBeInTheDocument();
    expect(made.oscillators).toBe(5); // the pop, the twinkle, the rising note
    advance(ROUND_PATH_LINE_MS);
    expect(states()).toEqual(['done', 'open']);
    advance(ROUND_PATH_NEXT_MS - ROUND_PATH_LINE_MS);
    expect(states()).toEqual(['done', 'next']);
  });

  it('later rounds: the round before, the one just finished and the next', () => {
    render(<RoundPath round={6} animate={false} onAnimated={vi.fn()} />);
    expect(labels()).toBe('Round 5Round 6Round 7');
  });

  it('after Back (already played): shown finished at once, with no sound and no stars', () => {
    const onAnimated = vi.fn();
    render(<RoundPath round={2} animate={false} onAnimated={onAnimated} />);
    expect(states()).toEqual(['done', 'done', 'next']);
    advance(ROUND_PATH_DELAY_MS + ROUND_PATH_NEXT_MS);
    expect(made.oscillators).toBe(0);
    expect(screen.queryByTestId('round-sparkles')).toBeNull();
    expect(onAnimated).not.toHaveBeenCalled();
  });

  it('with "reduce motion": no movement or stars, but the sound still plays', () => {
    allowMotion(false);
    render(<RoundPath round={1} animate onAnimated={vi.fn()} />);
    expect(states()).toEqual(['done', 'next']);
    advance(ROUND_PATH_DELAY_MS);
    expect(made.oscillators).toBe(5);
    expect(screen.queryByTestId('round-sparkles')).toBeNull();
  });

  it('with sound off, it plays silent', () => {
    setSoundOn(false);
    render(<RoundPath round={1} animate onAnimated={vi.fn()} />);
    advance(ROUND_PATH_DELAY_MS);
    expect(states()).toEqual(['done', 'open']);
    expect(made.oscillators).toBe(0);
  });
});
