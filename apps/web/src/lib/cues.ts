import { useEffect } from 'react';
import { sharedAudio } from './audio';
import { isSoundOn } from './sound';

/**
 * Short, quiet sounds for the buttons and swipes (D-207), made in the browser like the knock (Web
 * Audio, no files). Each one matches what the button means: Next steps up, Back steps down, the
 * green Know chimes, Don't know falls softly, a blocked move thuds "no". They follow the sound
 * switch; admin screens are silent.
 */
export type Cue =
  | 'tap'
  | 'start'
  | 'next'
  | 'back'
  | 'flip'
  | 'hint'
  | 'hintCover'
  | 'know'
  | 'knowAgain'
  | 'dontKnow'
  | 'locked'
  | 'swipeNext'
  | 'swipeBack'
  | 'blocked'
  | 'soundOn'
  | 'logo'
  | 'topicUp'
  | 'topicDown'
  | 'topicPicked'
  | 'dust'
  | 'dustBack';

type Tone = { f: number; f2?: number; dur: number; vol: number; type?: OscillatorType };
type Noise = {
  f: number;
  f2?: number;
  dur: number;
  vol: number;
  filter?: BiquadFilterType;
  q?: number;
  attack?: number;
};

/** Where every cue plays, so a bigger sound (the round break, the applause) can cut them short. */
let bus: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
/** The context the noise was made on: a fresh context (D-211) makes its own. */
let noiseOwner: AudioContext | null = null;
/** Set when a cue plays during a click: the button's own cue, so the click adds no generic one. */
let cuePlayed = false;
/** When a cue last played: a dropdown's click just after its choice (closing it) adds no click. */
let lastCueAt = -Infinity;

function output(context: AudioContext): GainNode {
  if (!bus || bus.context !== context) {
    bus = context.createGain();
    bus.connect(context.destination);
  }
  return bus;
}

function tone(context: AudioContext, t0: number, { f, f2, dur, vol, type = 'sine' }: Tone) {
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f, t0);
  if (f2) osc.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(output(context));
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(context: AudioContext, t0: number, n: Noise) {
  if (!noiseBuffer || noiseOwner !== context) {
    noiseOwner = context;
    noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  source.buffer = noiseBuffer;
  filter.type = n.filter ?? 'bandpass';
  filter.Q.value = n.q ?? 1;
  filter.frequency.setValueAtTime(n.f, t0);
  if (n.f2) filter.frequency.exponentialRampToValueAtTime(n.f2, t0 + n.dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(n.vol, t0 + (n.attack ?? 0.004));
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur);
  source.connect(filter).connect(gain).connect(output(context));
  source.start(t0);
  source.stop(t0 + n.dur + 0.05);
}

/** A tiny glassy bell: a sine with a quieter, higher partial. */
const bell = (c: AudioContext, t: number, f: number, vol: number, dur: number) => {
  tone(c, t, { f, dur, vol });
  tone(c, t, { f: f * 2.76, dur: dur * 0.5, vol: vol * 0.35 });
};

const tick = (c: AudioContext, t: number, f: number) => {
  noise(c, t, { f: f * 2, dur: 0.03, vol: 0.22, q: 2 });
  tone(c, t, { f, dur: 0.05, vol: 0.06 });
};

/** Sixteen tiny grains over three quarters of a second; `when` says how they are spread (0–1). */
const grains = (c: AudioContext, t: number, when: (u: number) => number) => {
  for (let i = 0; i < 16; i++)
    noise(c, t + when(Math.random()) * 0.75, {
      f: 3000 + Math.random() * 3500,
      dur: 0.018,
      vol: 0.05,
      q: 3,
      attack: 0.003,
    });
};

/** The sounds, at the agreed medium-low level (about the knock's). */
const CUES: Record<Cue, (c: AudioContext, t: number) => void> = {
  // A crisp tiny click, like a phone keyboard.
  tap: (c, t) => noise(c, t, { f: 3200, dur: 0.022, vol: 0.25, q: 2.5, attack: 0.002 }),
  // Three quick rising notes: "let's go".
  start: (c, t) =>
    [659, 880, 1319].forEach((f, i) =>
      tone(c, t + i * 0.065, { f, dur: 0.18 + i * 0.05, vol: 0.08, type: 'triangle' }),
    ),
  // A light tick stepping up (Next) or down (Back), like turning a page.
  next: (c, t) => {
    tick(c, t, 1175);
    tone(c, t + 0.045, { f: 1568, dur: 0.07, vol: 0.05 });
  },
  back: (c, t) => {
    tick(c, t, 1175);
    tone(c, t + 0.045, { f: 880, dur: 0.07, vol: 0.05 });
  },
  // A card flicked over.
  flip: (c, t) => {
    noise(c, t, { f: 1200, f2: 4200, dur: 0.11, vol: 0.2, q: 1.2 });
    tone(c, t + 0.06, { f: 520, f2: 380, dur: 0.06, vol: 0.06, type: 'triangle' });
  },
  // A small sparkle: something revealed (rising) ...
  hint: (c, t) => {
    tone(c, t, { f: 1760, dur: 0.22, vol: 0.06 });
    tone(c, t + 0.06, { f: 2637, dur: 0.3, vol: 0.045 });
  },
  // ... and covered again: the same two notes falling (D-210).
  hintCover: (c, t) => {
    tone(c, t, { f: 2637, dur: 0.22, vol: 0.045 });
    tone(c, t + 0.06, { f: 1760, dur: 0.3, vol: 0.06 });
  },
  // Two bright notes: known for good.
  know: (c, t) => {
    tone(c, t, { f: 1319, dur: 0.2, vol: 0.09, type: 'triangle' });
    tone(c, t + 0.09, { f: 1760, dur: 0.35, vol: 0.09, type: 'triangle' });
  },
  // One round marimba "pop": known for now, smaller than the green.
  knowAgain: (c, t) => {
    tone(c, t, { f: 784, dur: 0.22, vol: 0.13 });
    tone(c, t, { f: 3136, dur: 0.05, vol: 0.03 });
  },
  // Two soft falling wooden notes: "later", not a "wrong" buzzer.
  dontKnow: (c, t) => {
    tone(c, t, { f: 440, dur: 0.14, vol: 0.12, type: 'triangle' });
    tone(c, t + 0.09, { f: 349, dur: 0.2, vol: 0.11, type: 'triangle' });
  },
  // A dull soft click: locked.
  locked: (c, t) => {
    tone(c, t, { f: 210, dur: 0.08, vol: 0.14, type: 'triangle' });
    noise(c, t, { f: 1500, dur: 0.025, vol: 0.12, q: 1.5 });
  },
  // An airy whoosh, rising for Next and falling for Back.
  swipeNext: (c, t) => noise(c, t, { f: 500, f2: 2600, dur: 0.2, vol: 0.14, q: 0.8, attack: 0.05 }),
  swipeBack: (c, t) => noise(c, t, { f: 2600, f2: 500, dur: 0.2, vol: 0.14, q: 0.8, attack: 0.05 }),
  // Three soft thuds fading with the card's "no" shake.
  blocked: (c, t) =>
    (
      [
        [0, 0.16],
        [0.13, 0.1],
        [0.25, 0.06],
      ] as const
    ).forEach(([d, vol]) => tone(c, t + d, { f: 170, f2: 140, dur: 0.07, vol, type: 'triangle' })),
  // The logo, tapped (D-208): a card swish while "Flip" turns over, then a tiny bell as each of
  // "Gloss"'s three sparkles lights up (at 0.38, 0.5 and 0.72 s, D-206).
  logo: (c, t) => {
    noise(c, t + 0.05, { f: 900, f2: 3800, dur: 0.32, vol: 0.12, q: 1.1, attack: 0.08 });
    noise(c, t + 0.42, { f: 3500, f2: 1200, dur: 0.22, vol: 0.07, q: 1.1, attack: 0.04 });
    bell(c, t + 0.42, 2637, 0.06, 0.45);
    bell(c, t + 0.56, 3136, 0.07, 0.55);
    bell(c, t + 0.78, 3951, 0.05, 0.6);
  },
  // The Topic dropdown (D-213): a soft tick per arrow-key step, lower going up the list and
  // higher going down; a warm bell with a quiet echo when a topic is picked.
  topicUp: (c, t) => {
    noise(c, t, { f: 2600, dur: 0.02, vol: 0.16, q: 2.5, attack: 0.002 });
    tone(c, t, { f: 1110, dur: 0.04, vol: 0.04 });
  },
  topicDown: (c, t) => {
    noise(c, t, { f: 3600, dur: 0.02, vol: 0.16, q: 2.5, attack: 0.002 });
    tone(c, t, { f: 1480, dur: 0.04, vol: 0.04 });
  },
  topicPicked: (c, t) => {
    bell(c, t, 1319, 0.08, 0.7);
    bell(c, t + 0.16, 1319, 0.025, 0.5);
  },
  // A saved card crumbling to dust (D-234): an airy fall with tiny grains, thinning out ...
  dust: (c, t) => {
    noise(c, t, { f: 2800, f2: 500, dur: 0.8, vol: 0.09, q: 0.7, attack: 0.05 });
    grains(c, t, (u) => u * u);
  },
  // ... and rebuilt: the same backwards, with a soft note as the card is whole again.
  dustBack: (c, t) => {
    noise(c, t, { f: 600, f2: 2600, dur: 0.85, vol: 0.07, q: 0.7, attack: 0.62 });
    grains(c, t, (u) => 1 - u * u);
    tone(c, t + 0.86, { f: 1319, dur: 0.3, vol: 0.035 });
  },
  // A short two-note chime: sound is on.
  soundOn: (c, t) => {
    tone(c, t, { f: 1047, dur: 0.18, vol: 0.08 });
    tone(c, t + 0.08, { f: 1568, dur: 0.3, vol: 0.07 });
  },
};

/**
 * Plays a cue if sound is on. A context still waking from this very tap gets a moment (iPhones);
 * one that wakes later plays nothing, so a late tap never brings an old sound.
 */
export function playCue(cue: Cue): void {
  const context = sharedAudio();
  cuePlayed = true;
  lastCueAt = performance.now();
  if (!isSoundOn() || !context) return;
  const play = () => {
    try {
      CUES[cue](context, context.currentTime + 0.01);
    } catch {
      // No sound where the browser refuses.
    }
  };
  if (context.state === 'running') return play();
  const asked = performance.now();
  void context
    .resume()
    .then(() => {
      if (performance.now() - asked < 200) play();
    })
    .catch(() => undefined);
}

/** The notes of "Cards per practice", rising (C, D, E, G, A, then on up the same scale). */
const STEP_NOTES = [1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637];

/**
 * "Cards per practice" (D-213): a short xylophone note for the option at `index`, higher for more
 * cards, so dragging the pill across plays a quick run up or down.
 */
export function playStep(index: number): void {
  const context = sharedAudio();
  cuePlayed = true;
  lastCueAt = performance.now();
  if (!isSoundOn() || !context || context.state !== 'running') return;
  const f = STEP_NOTES[Math.max(0, Math.min(index, STEP_NOTES.length - 1))]!;
  try {
    const t = context.currentTime + 0.01;
    // Half the first level (D-214): soft taps, just above the generic click.
    tone(context, t, { f, dur: 0.18, vol: 0.055 });
    tone(context, t, { f: f * 4, dur: 0.04, vol: 0.015 });
  } catch {
    // No sound where the browser refuses.
  }
}

/** Cuts every cue short: a bigger sound (the round break, the applause) takes their place. */
export function silenceCues(): void {
  if (!bus) return;
  bus.disconnect();
  bus = null;
}

const CUE_NAMES = new Set<string>(Object.keys(CUES));

/**
 * Every button, link and dropdown clicked gets a sound: its `data-sound` (the nearest one, so a
 * screen can say `data-sound="none"`), or the generic tap. The button is read as the click begins,
 * since the page may redraw or disable it while handling the click (the sound switch's icon,
 * Start). The sound plays just after the click is handled, so a button that played its own cue (an
 * answer in a practice, Flip, Next) adds nothing; and it doesn't depend on the click reaching the
 * document, which a button that stops it (the bookmark) or a page that redraws everything (the
 * language switch) would prevent (D-212).
 */
export function useButtonSounds(): void {
  useEffect(() => {
    const beforeClick = (e: MouseEvent) => {
      cuePlayed = false;
      const target = e.target instanceof Element ? e.target : null;
      const control = target?.closest('button, a[href], select, summary, [role="button"]');
      const named =
        control && !control.matches(':disabled')
          ? (control.closest('[data-sound]')?.getAttribute('data-sound') ?? 'tap')
          : null;
      if (!named || named === 'none') return;
      window.setTimeout(() => {
        if (cuePlayed) return;
        if (control?.tagName === 'SELECT' && performance.now() - lastCueAt < 150) return;
        if (named === 'soundOn') {
          if (isSoundOn()) playCue('soundOn'); // switched on: a preview; switched off: silence
          return;
        }
        playCue(CUE_NAMES.has(named) ? (named as Cue) : 'tap');
      }, 0);
    };
    document.addEventListener('click', beforeClick, true);
    return () => document.removeEventListener('click', beforeClick, true);
  }, []);
}
