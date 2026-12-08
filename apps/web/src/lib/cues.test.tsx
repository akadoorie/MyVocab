import { fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { unlockSound } from './audio';
import { playCue, silenceCues, useButtonSounds } from './cues';
import { setSoundOn } from './sound';

// A stand-in for the browser's audio: counts the tones (oscillators) and the clicks and swishes
// (noise sources) each cue makes.
const made = { tones: 0, noises: 0, busCut: 0 };
const node = () => {
  const n = {
    gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    Q: { value: 1 },
    frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    type: '',
    connect: (to: unknown) => to ?? n,
    disconnect: () => void made.busCut++,
  };
  return n;
};
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  createBuffer() {
    return { sampleRate: this.sampleRate, getChannelData: () => new Float32Array(8) };
  }
  createBufferSource() {
    made.noises++;
    return { buffer: null, connect: (to: unknown) => to, start: vi.fn(), stop: vi.fn() };
  }
  createGain() {
    return { ...node(), context: this };
  }
  createBiquadFilter() {
    return node();
  }
  createOscillator() {
    made.tones++;
    return { ...node(), start: vi.fn(), stop: vi.fn() };
  }
}
vi.stubGlobal('AudioContext', FakeAudioContext);
afterAll(() => vi.unstubAllGlobals());

function Page({ children }: { children: React.ReactNode }) {
  useButtonSounds();
  return <>{children}</>;
}

beforeEach(() => {
  setSoundOn(true);
  unlockSound(); // the first tap's unlock (its silent sample counts as one noise source)
  made.tones = 0;
  made.noises = 0;
  made.busCut = 0;
});

describe('button sounds (D-207)', () => {
  it('a button with no sound of its own plays the generic click', () => {
    const view = render(
      <Page>
        <button type="button">Reset</button>
      </Page>,
    );
    fireEvent.click(view.getByText('Reset'));
    expect(made).toMatchObject({ tones: 0, noises: 1 });
  });

  it('a button names its sound with data-sound', () => {
    const view = render(
      <Page>
        <button type="button" data-sound="start">
          Start
        </button>
      </Page>,
    );
    fireEvent.click(view.getByText('Start'));
    expect(made).toMatchObject({ tones: 3, noises: 0 }); // three rising notes
  });

  it('a button that plays its own cue gets no extra click', () => {
    const view = render(
      <Page>
        <button type="button" onClick={() => playCue('know')}>
          I know
        </button>
      </Page>,
    );
    fireEvent.click(view.getByText('I know'));
    expect(made).toMatchObject({ tones: 2, noises: 0 }); // the two bright notes only
  });

  it('nothing under data-sound="none", nothing from a disabled button', () => {
    const view = render(
      <Page>
        <div data-sound="none">
          <button type="button">Admin</button>
        </div>
        <button type="button" disabled>
          Off
        </button>
      </Page>,
    );
    fireEvent.click(view.getByText('Admin'));
    fireEvent.click(view.getByText('Off'));
    expect(made).toMatchObject({ tones: 0, noises: 0 });
  });

  it('follows the sound switch: silent when sound is off', () => {
    setSoundOn(false);
    const view = render(
      <Page>
        <button type="button">Reset</button>
      </Page>,
    );
    fireEvent.click(view.getByText('Reset'));
    playCue('swipeNext');
    expect(made).toMatchObject({ tones: 0, noises: 0 });
  });

  it('the sound switch chimes when turned on, and stays silent when turned off', () => {
    const view = render(
      <Page>
        <button type="button" data-sound="soundOn" onClick={() => setSoundOn(false)}>
          Off
        </button>
        <button type="button" data-sound="soundOn" onClick={() => setSoundOn(true)}>
          On
        </button>
      </Page>,
    );
    fireEvent.click(view.getByText('Off'));
    expect(made.tones).toBe(0);
    fireEvent.click(view.getByText('On'));
    expect(made.tones).toBe(2);
  });

  it('a button the page disables or redraws during its click still sounds', () => {
    function Starting() {
      const [busy, setBusy] = useState(false);
      return (
        <button type="button" data-sound="start" disabled={busy} onClick={() => setBusy(true)}>
          {busy ? <span>Starting</span> : <span>Start</span>}
        </button>
      );
    }
    const view = render(
      <Page>
        <Starting />
      </Page>,
    );
    fireEvent.click(view.getByText('Start'));
    expect(made.tones).toBe(3);
  });

  it('the logo plays its swish and three twinkles instead of the click (D-208)', () => {
    const view = render(
      <Page>
        <a href="/" data-sound="logo" onClick={(e) => e.preventDefault()}>
          FlipGloss
        </a>
      </Page>,
    );
    fireEvent.click(view.getByText('FlipGloss'));
    expect(made).toMatchObject({ tones: 6, noises: 2 });
  });

  it('a bigger sound cuts the cues short', () => {
    playCue('dontKnow');
    silenceCues();
    expect(made.busCut).toBe(1);
  });
});
