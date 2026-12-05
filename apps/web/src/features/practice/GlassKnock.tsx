import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { isSoundOn } from './Celebration';

/** Three taps over about a second, then the card tilts for about 0.8 s (D-137). */
export const KNOCK_TAP_TIMES_MS = [0, 330, 660] as const;
export const KNOCK_TAPS_MS = 1000;
export const KNOCK_TILT_MS = 800;
/**
 * Before a knock starts (D-176): a short pause, so a phone just unlocked or switched back to is
 * drawing the page again (then two drawn frames confirm it) ...
 */
export const KNOCK_START_DELAY_MS = 500;
/** ... and at most this long for sleeping audio to wake. Still asleep: the knock plays silent. */
export const KNOCK_AUDIO_WAIT_MS = 300;

/**
 * A knuckle on glass, made in the browser (Web Audio, no sound file): a short bright "tink", two
 * high partials that fade within a fifth of a second. Quiet, and skipped when sound is off.
 */
export function playTink(context: AudioContext, at: number): GainNode {
  const out = context.createGain();
  out.gain.setValueAtTime(0.0001, at);
  out.gain.exponentialRampToValueAtTime(0.18, at + 0.004);
  out.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
  out.connect(context.destination);
  for (const [freq, level] of [
    [2350, 1],
    [3720, 0.45],
  ] as const) {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.value = level;
    osc.connect(gain).connect(out);
    osc.start(at);
    osc.stop(at + 0.2);
  }
  return out;
}

/**
 * One audio context for the knock, made and unlocked during a tap. iPhones (and other browsers
 * with autoplay rules) only let a page play sound it started in response to a tap, and the knock
 * comes after two minutes without any: a context created then stays silent.
 */
let sharedContext: AudioContext | null = null;

function audioContextClass(): typeof AudioContext | undefined {
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  );
}

/** Called on a tap or key: creates (or wakes) the context and plays a silent sample to unlock it. */
export function unlockKnockSound(): void {
  const Ctx = audioContextClass();
  if (!Ctx) return;
  try {
    sharedContext ??= new Ctx();
    if (sharedContext.state !== 'running') void sharedContext.resume();
    const silent = sharedContext.createBuffer(1, 1, 22050);
    const source = sharedContext.createBufferSource();
    source.buffer = silent;
    source.connect(sharedContext.destination);
    source.start(0);
  } catch {
    // No audio here: the knock is still seen.
  }
}

/**
 * Unlocks the knock's sound on the practice's taps and keys. It keeps listening: a phone or browser
 * can put the audio back to sleep (app switched, phone locked, a call), and the next tap wakes it.
 */
export function useUnlockKnockSound(): void {
  useEffect(() => {
    const events = ['touchend', 'click', 'keydown'] as const;
    const unlock = () => {
      if (sharedContext?.state !== 'running') unlockKnockSound();
    };
    for (const type of events) document.addEventListener(type, unlock, true);
    return () => {
      for (const type of events) document.removeEventListener(type, unlock, true);
    };
  }, []);
}

/**
 * The shared audio, if sound is on and it is awake now (else null). For sounds that follow a tap
 * right away, such as the round break's (D-177): nothing is queued on a sleeping context.
 */
export function awakeSound(): AudioContext | null {
  const context = sharedContext;
  return isSoundOn() && context?.state === 'running' ? context : null;
}

const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));
const nextFrame = () => new Promise<void>((done) => window.requestAnimationFrame(() => done()));

/**
 * The knock's audio, awake and ready to play now, or null: sound off, never unlocked by a tap, or
 * still asleep after KNOCK_AUDIO_WAIT_MS (a phone back from another app may refuse until a tap).
 * Nothing is queued on a sleeping context, so a later tap can never play an old knock (D-176).
 */
async function readyKnockSound(): Promise<AudioContext | null> {
  const context = sharedContext;
  if (!isSoundOn() || !context) return null;
  if (context.state !== 'running') {
    try {
      await Promise.race([context.resume(), wait(KNOCK_AUDIO_WAIT_MS)]);
    } catch {
      // Refused: the knock is still seen.
    }
  }
  return context.state === 'running' ? context : null;
}

/** The three taps on an awake context, from now; the returned function silences what's left. */
function playKnock(context: AudioContext): () => void {
  try {
    const start = context.currentTime + 0.03;
    const outs = KNOCK_TAP_TIMES_MS.map((t) => playTink(context, start + t / 1000));
    return () => outs.forEach((out) => out.disconnect());
  } catch {
    return () => undefined; // no sound where the browser refuses: the knock is still seen
  }
}

/**
 * The knock on the glass when a practice is idle (D-137, D-138): a glass layer lies over the card, a
 * fist behind it, in the free space of the card's top line, taps three times, each with a ring on the
 * glass and a "tink"; then the card tilts left and right, smaller each time, and settles. With "reduce motion", a soft glow pulse on the card's edge instead
 * (the sound still plays if on). Decorative: nothing for screen readers.
 *
 * Sound and sight start together (D-176): after a short pause and two drawn frames, once the audio
 * is known to be awake (or not: then silent). Leaving the page mid-knock stops both, and that knock
 * counts as done; leaving before it starts keeps it for the return.
 */
export function GlassKnock({
  card,
  animate,
  onDone,
}: {
  /** The card's box: the tilt and the glow go on it. */
  card: RefObject<HTMLElement | null>;
  animate: boolean;
  onDone: () => void;
}) {
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const el = card.current;
    const timers: number[] = [];
    // Each try to start counts up; leaving the page before the start drops the try under way.
    let attempt = 0;
    let begun = false;
    let ended = false;
    let silence = () => undefined as void;
    const stop = () => {
      ended = true;
      timers.forEach((t) => window.clearTimeout(t));
      silence();
      el?.classList.remove('knock-tilt', 'knock-glow');
    };
    const finish = () => {
      stop();
      onDone();
    };
    const begin = async (id: number) => {
      const current = () => id === attempt && !ended;
      await wait(KNOCK_START_DELAY_MS);
      if (!current()) return;
      await nextFrame();
      await nextFrame();
      if (!current()) return;
      const context = await readyKnockSound();
      if (!current() || document.visibilityState !== 'visible') return;
      // The same moment for both: the taps are scheduled as the glass and the fist appear.
      begun = true;
      if (context) silence = playKnock(context);
      setStarted(true);
      if (animate)
        timers.push(window.setTimeout(() => el?.classList.add('knock-tilt'), KNOCK_TAPS_MS));
      else el?.classList.add('knock-glow');
      timers.push(window.setTimeout(finish, KNOCK_TAPS_MS + KNOCK_TILT_MS));
    };
    // Away mid-knock: both stop, and it counts as done. Away before it began: it starts over on the
    // return, with the pause again.
    const onVisibility = () => {
      if (ended) return;
      if (document.visibilityState !== 'visible') {
        if (begun) finish();
        else attempt++;
      } else if (!begun) void begin(++attempt);
    };
    document.addEventListener('visibilitychange', onVisibility);
    void begin(attempt);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [card, animate, onDone]);

  // The fist goes in the free space of the card's top line: between the direction label and the next
  // thing on the right (the "Clicked" chip when shown, else the bookmark), so it covers neither. It
  // shrinks a little when that space is narrow (phones with the chip). Without that row (the round
  // break), the CSS default applies.
  const handSpot = useRef<HTMLDivElement>(null);
  const ringSpot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = card.current;
    const box = el?.getBoundingClientRect();
    const side = el?.querySelector('.flip-card__inner')?.getAttribute('data-side') ?? 'front';
    const row = el?.querySelector(`.flip-card__${side} .flip-card__row`);
    const label = row?.querySelector('.chip:not(.answer-chip)')?.getBoundingClientRect();
    const next = (
      row?.querySelector('.answer-chip') ?? row?.querySelector('.bookmark')
    )?.getBoundingClientRect();
    if (!box || !row || !label || !next || label.width === 0) return;
    const rowBox = row.getBoundingClientRect();
    const width = Math.max(30, Math.min(3.4 * 16, next.left - label.right - 8));
    const height = width * (4.1 / 3.4);
    const left = (label.right + next.left) / 2 - width / 2 - box.left;
    const top = rowBox.top + rowBox.height / 2 - height * 0.42 - box.top;
    for (const spot of [handSpot.current, ringSpot.current]) {
      if (!spot) continue;
      spot.style.left = `${Math.round(left)}px`;
      spot.style.top = `${Math.round(top)}px`;
      spot.style.width = `${Math.round(width)}px`;
      spot.style.height = `${Math.round(height)}px`;
    }
  }, [card, started]);

  if (!animate || !started) return null;
  return (
    <div className="glass-knock" aria-hidden="true" data-testid="glass-knock">
      {/* The fist sits behind the glass, at the top right of the card, left of the bookmark. */}
      <div ref={handSpot} className="glass-knock__spot">
        {/* A fist in three-quarter view with a sleeve cuff (D-138): four folded fingers, the thumb
            rising on the right with its nail, soft shading. Neutral tone for the dark theme. */}
        <svg className="glass-knock__hand" viewBox="0 0 120 140">
          <defs>
            <linearGradient id="gk-skin" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f3eefb" />
              <stop offset="0.55" stopColor="#d8cdea" />
              <stop offset="1" stopColor="#a596c4" />
            </linearGradient>
            <radialGradient id="gk-finger" cx="0.5" cy="0.25" r="0.85">
              <stop offset="0" stopColor="#f7f3fd" />
              <stop offset="0.65" stopColor="#d6cbe8" />
              <stop offset="1" stopColor="#9f90c0" />
            </radialGradient>
            <linearGradient id="gk-gap" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#5a4b86" />
              <stop offset="1" stopColor="#3a2f63" />
            </linearGradient>
            <linearGradient id="gk-nail" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff7fb" />
              <stop offset="1" stopColor="#e4d6ea" />
            </linearGradient>
            <linearGradient id="gk-cuff" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#4a3f7a" />
              <stop offset="0.5" stopColor="#6c5fa6" />
              <stop offset="1" stopColor="#3d3368" />
            </linearGradient>
          </defs>
          <path
            d="M42 100 C46 114 44 128 40 140 L96 140 C90 126 88 112 90 100 Z"
            fill="url(#gk-cuff)"
            stroke="#2c2450"
            strokeWidth="1.1"
          />
          <path d="M41 101 C58 104 76 104 91 101" stroke="#8b7fc8" strokeWidth="2" fill="none" />
          <path
            d="M22 48 C22 32 32 22 48 21 L82 21 C98 22 106 34 104 50 L100 84 C98 96 88 104 74 104 L46 102 C32 100 22 92 22 78 Z"
            fill="url(#gk-gap)"
          />
          <g fill="url(#gk-finger)" stroke="#7a6ca0" strokeWidth="1">
            <path d="M24 44 C24 35 29 31 35 31 C41 31 45 35 45 42 L44 72 C44 77 40 80 34 80 C28 80 24 77 24 72 Z" />
            <path d="M46 36 C46 27 51 23 57 23 C63 23 68 27 68 36 L67 73 C67 78 62 81 56 81 C50 81 46 78 46 73 Z" />
            <path d="M69 35 C69 27 74 23 80 23 C86 23 90 27 90 35 L89 72 C89 77 85 80 79 80 C73 80 69 77 69 72 Z" />
            <path d="M91 40 C91 33 95 29 99 29 C103 29 105 33 105 40 L103 68 C103 73 100 76 96 76 C92 76 90 73 90 68 Z" />
          </g>
          <path
            d="M28 56 q6 3 12 0 M50 54 q6 3 12 0 M73 54 q6 3 12 0 M93 55 q4 2 9 0"
            stroke="#9a8cc0"
            strokeWidth="1"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M100 56 C110 60 112 74 106 84 C100 92 88 94 80 90 C72 86 72 78 80 74 C88 70 93 62 100 56 Z"
            fill="url(#gk-skin)"
            stroke="#7a6ca0"
            strokeWidth="1.1"
          />
          <path
            d="M86 76 C92 74 98 77 98 83 C98 88 92 90 87 88 C83 87 82 84 82 81 C82 78 83 77 86 76 Z"
            fill="url(#gk-nail)"
            stroke="#9a8cc0"
            strokeWidth="0.8"
          />
        </svg>
      </div>
      <div className="glass-knock__glass" />
      <div ref={ringSpot} className="glass-knock__spot">
        {KNOCK_TAP_TIMES_MS.map((t) => (
          <span key={t} className="glass-knock__ring" style={{ animationDelay: `${t}ms` }} />
        ))}
      </div>
    </div>
  );
}
