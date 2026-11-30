import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { isSoundOn } from './Celebration';

/** Three taps over about a second, then the card tilts for about 0.8 s (D-137). */
export const KNOCK_TAP_TIMES_MS = [0, 330, 660] as const;
export const KNOCK_TAPS_MS = 1000;
export const KNOCK_TILT_MS = 800;

/**
 * A knuckle on glass, made in the browser (Web Audio, no sound file): a short bright "tink", two
 * high partials that fade within a fifth of a second. Quiet, and skipped when sound is off.
 */
export function playTink(context: AudioContext, at: number): void {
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

function knockSound(): void {
  if (!isSoundOn()) return;
  const context = sharedContext;
  if (!context) return; // never unlocked by a tap: the browser wouldn't play it anyway
  try {
    if (context.state !== 'running') void context.resume();
    const start = context.currentTime + 0.02;
    for (const t of KNOCK_TAP_TIMES_MS) playTink(context, start + t / 1000);
  } catch {
    // No sound where the browser refuses: the knock is still seen.
  }
}

/**
 * The knock on the glass at 2 minutes idle (D-137): a glass layer lies over the card, a fist behind
 * it at the top right (left of the bookmark) taps three times, each with a ring on the glass and a
 * "tink"; then the card tilts left and right, smaller each time, and settles. With "reduce motion", a soft glow pulse on the card's edge instead
 * (the sound still plays if on). Decorative: nothing for screen readers.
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
  useEffect(() => {
    knockSound();
    const el = card.current;
    const timers: number[] = [];
    if (animate) {
      timers.push(
        window.setTimeout(() => el?.classList.add('knock-tilt'), KNOCK_TAPS_MS),
        window.setTimeout(() => {
          el?.classList.remove('knock-tilt');
          onDone();
        }, KNOCK_TAPS_MS + KNOCK_TILT_MS),
      );
    } else {
      el?.classList.add('knock-glow');
      timers.push(
        window.setTimeout(() => {
          el?.classList.remove('knock-glow');
          onDone();
        }, KNOCK_TAPS_MS + KNOCK_TILT_MS),
      );
    }
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      el?.classList.remove('knock-tilt', 'knock-glow');
    };
  }, [card, animate, onDone]);

  // The fist sits just left of the card's bookmark, wherever the layout puts it (phone or desktop);
  // without a bookmark (the round break), the CSS default at the top right applies.
  const handSpot = useRef<HTMLDivElement>(null);
  const ringSpot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = card.current?.getBoundingClientRect();
    const mark = card.current?.querySelector('[data-testid="bookmark"]')?.getBoundingClientRect();
    if (!box || !mark || mark.width === 0) return;
    const height = 4.1 * 16;
    for (const el of [handSpot.current, ringSpot.current]) {
      if (!el) continue;
      el.style.right = `${Math.round(box.right - mark.left + 4)}px`;
      el.style.top = `${Math.round(mark.top - box.top + mark.height / 2 - height * 0.42)}px`;
    }
  }, [card]);

  if (!animate) return null;
  return (
    <div className="glass-knock" aria-hidden="true" data-testid="glass-knock">
      {/* The fist sits behind the glass, at the top right of the card, left of the bookmark. */}
      <div ref={handSpot} className="glass-knock__spot">
        <svg className="glass-knock__hand" viewBox="0 0 64 78">
          <g strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round">
            {/* Wrist, back of the hand, four curled fingers and the thumb across them (a fist). */}
            <rect x="19" y="54" width="26" height="24" rx="5" />
            <rect x="8" y="22" width="48" height="38" rx="12" />
            <rect x="8" y="9" width="12" height="25" rx="6" />
            <rect x="20" y="7" width="12" height="27" rx="6" />
            <rect x="32" y="7" width="12" height="27" rx="6" />
            <rect x="44" y="10" width="12" height="24" rx="6" />
            <path d="M10 41c0-3 2-5 5-5h20c3 0 5 2.5 5 5.5s-2 5.5-5 5.5H17c-4 0-7-2.5-7-6z" />
          </g>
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
