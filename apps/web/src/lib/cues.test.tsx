import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { unlockSound } from './audio';
import { playCue, playStep, silenceCues, useButtonSounds } from './cues';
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

/** A click, then the moment after it when the button's sound plays. */
async function tap(el: Element) {
  fireEvent.click(el);
  await act(() => new Promise((done) => setTimeout(done, 0)));
}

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
  it('a button with no sound of its own plays the generic click', async () => {
    const view = render(
      <Page>
        <button type="button">Reset</button>
      </Page>,
    );
    await tap(view.getByText('Reset'));
    expect(made).toMatchObject({ tones: 0, noises: 1 });
  });

  it('a button names its sound with data-sound', async () => {
    const view = render(
      <Page>
        <button type="button" data-sound="start">
          Start
        </button>
      </Page>,
    );
    await tap(view.getByText('Start'));
    expect(made).toMatchObject({ tones: 3, noises: 0 }); // three rising notes
  });

  it('a button that plays its own cue gets no extra click', async () => {
    const view = render(
      <Page>
        <button type="button" onClick={() => playCue('know')}>
          I know
        </button>
      </Page>,
    );
    await tap(view.getByText('I know'));
    expect(made).toMatchObject({ tones: 2, noises: 0 }); // the two bright notes only
  });

  it('nothing under data-sound="none", nothing from a disabled button', async () => {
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
    await tap(view.getByText('Admin'));
    await tap(view.getByText('Off'));
    expect(made).toMatchObject({ tones: 0, noises: 0 });
  });

  it('follows the sound switch: silent when sound is off', async () => {
    setSoundOn(false);
    const view = render(
      <Page>
        <button type="button">Reset</button>
      </Page>,
    );
    await tap(view.getByText('Reset'));
    playCue('swipeNext');
    expect(made).toMatchObject({ tones: 0, noises: 0 });
  });

  it('the sound switch chimes when turned on, and stays silent when turned off', async () => {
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
    await tap(view.getByText('Off'));
    expect(made.tones).toBe(0);
    await tap(view.getByText('On'));
    expect(made.tones).toBe(2);
  });

  it('a button the page disables or redraws during its click still sounds', async () => {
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
    await tap(view.getByText('Start'));
    expect(made.tones).toBe(3);
  });

  it('the logo plays its swish and three twinkles instead of the click (D-208)', async () => {
    const view = render(
      <Page>
        <a href="/" data-sound="logo" onClick={(e) => e.preventDefault()}>
          FlipGloss
        </a>
      </Page>,
    );
    await tap(view.getByText('FlipGloss'));
    expect(made).toMatchObject({ tones: 6, noises: 2 });
  });

  it('sounds even when the button stops the click or the page redraws everything (D-212)', async () => {
    function Redraw() {
      const [n, setN] = useState(0);
      return (
        <Page key={n}>
          <button type="button" onClick={(e) => e.stopPropagation()}>
            Save
          </button>
          <button type="button" onClick={() => setN((x) => x + 1)}>
            עב
          </button>
        </Page>
      );
    }
    const view = render(<Redraw />);
    await tap(view.getByText('Save'));
    expect(made.noises).toBe(1);
    await tap(view.getByText('עב'));
    expect(made.noises).toBe(2);
  });

  it('Cards per practice: a note per value, higher for more cards (D-213)', async () => {
    const freqs: number[] = [];
    const real = FakeAudioContext.prototype.createOscillator;
    FakeAudioContext.prototype.createOscillator = function (this: FakeAudioContext) {
      const osc = real.call(this);
      osc.frequency.setValueAtTime = ((f: number) => void freqs.push(f)) as never;
      return osc;
    };
    playStep(0);
    playStep(4);
    FakeAudioContext.prototype.createOscillator = real;
    expect(freqs[0]).toBeLessThan(freqs[2]!); // 10 lower than 50 (two tones per note)
  });

  it('a click right after a choice (a dropdown closing) adds no click', async () => {
    const view = render(
      <Page>
        <select aria-label="Topic">
          <option>A</option>
        </select>
      </Page>,
    );
    playCue('topicPicked');
    await tap(view.getByLabelText('Topic'));
    expect(made.noises).toBe(0); // only the bell's tones
  });

  it('a bigger sound cuts the cues short', async () => {
    playCue('dontKnow');
    silenceCues();
    expect(made.busCut).toBe(1);
  });
});
