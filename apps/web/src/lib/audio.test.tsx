import { act, fireEvent, render } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedAudio, useUnlockSound } from './audio';

// A stand-in for the browser's audio: counts contexts made and closed.
const made = { contexts: 0, closed: 0 };
class FakeAudioContext {
  state: string = 'running';
  currentTime = 0;
  destination = {};
  constructor() {
    made.contexts++;
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    made.closed++;
    this.state = 'closed';
    return Promise.resolve();
  }
  createBuffer() {
    return {};
  }
  createBufferSource() {
    return { buffer: null, connect: vi.fn(), start: vi.fn() };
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

function Page() {
  useUnlockSound();
  return <button type="button">Tap</button>;
}

beforeEach(() => {
  made.contexts = 0;
  made.closed = 0;
  visibility = 'visible';
});

describe('the shared audio after the screen was off (D-211)', () => {
  it('the first tap after the page was hidden replaces the context; later taps keep it', async () => {
    const view = render(<Page />);
    fireEvent.click(view.getByText('Tap'));
    const first = sharedAudio();
    expect(first).not.toBeNull();
    await setVisible(false);
    await setVisible(true);
    // iPhones may claim "running" here although the audio is silent: replaced anyway.
    fireEvent.click(view.getByText('Tap'));
    expect(sharedAudio()).not.toBe(first);
    expect(made.closed).toBe(1);
    const fresh = sharedAudio();
    fireEvent.click(view.getByText('Tap'));
    expect(sharedAudio()).toBe(fresh);
    view.unmount();
  });

  it('a context iOS left "interrupted" is replaced on the next tap', () => {
    const view = render(<Page />);
    fireEvent.click(view.getByText('Tap'));
    const first = sharedAudio() as unknown as FakeAudioContext;
    first.state = 'interrupted';
    fireEvent.click(view.getByText('Tap'));
    expect(sharedAudio()).not.toBe(first);
    view.unmount();
  });
});
