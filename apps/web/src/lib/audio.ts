import { useEffect } from 'react';
import { isSoundOn } from './sound';

/**
 * One audio context for every sound made in the browser (the knock, the round break, the button
 * sounds), made and unlocked during a tap. iPhones (and other browsers with autoplay rules) only
 * let a page play sound it started in response to a tap: a context created later stays silent.
 */
let sharedContext: AudioContext | null = null;

function audioContextClass(): typeof AudioContext | undefined {
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  );
}

/** The shared context, or null before the first tap. */
export function sharedAudio(): AudioContext | null {
  return sharedContext;
}

/** Called on a tap or key: creates (or wakes) the context and plays a silent sample to unlock it. */
export function unlockSound(): void {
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
    // No audio here: everything is still seen.
  }
}

/**
 * Unlocks the sound on every tap and key, before the page handles them (capture). It keeps
 * listening: a phone or browser can put the audio back to sleep (app switched, phone locked, a
 * call), and the next tap wakes it.
 */
export function useUnlockSound(): void {
  useEffect(() => {
    const events = ['touchend', 'click', 'keydown'] as const;
    const unlock = () => {
      if (sharedContext?.state !== 'running') unlockSound();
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
