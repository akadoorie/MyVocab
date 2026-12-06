import { useEffect, useState } from 'react';

/**
 * "Listen" (D-184): English read aloud by the browser's own voices (Web Speech API, no server, no
 * file). Phones speak only in response to a tap, which the speaker button is. Where speech is
 * missing (some in-app browsers) or there is no English voice, there is no button.
 */

/** A natural pace, and the slower one for a second tap while it still speaks (as Google Translate). */
export const LISTEN_RATE = 1;
export const LISTEN_SLOW_RATE = 0.6;

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function'
    ? window.speechSynthesis
    : null;
}

/** American English first, then any English voice; the device's default one wins a tie. */
export function pickEnglishVoice(
  voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  const us = english.filter((v) => /^en[-_]us$/i.test(v.lang));
  const best = (list: SpeechSynthesisVoice[]) => list.find((v) => v.default) ?? list[0];
  return best(us) ?? best(english) ?? null;
}

/** The English voice to speak with, or null (no speech, or no English voice). Voices load late. */
export function useEnglishVoice(): SpeechSynthesisVoice | null {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(() =>
    pickEnglishVoice(synth()?.getVoices() ?? []),
  );
  useEffect(() => {
    const s = synth();
    if (!s) return;
    const update = () => setVoice(pickEnglishVoice(s.getVoices()));
    update();
    s.addEventListener?.('voiceschanged', update);
    return () => s.removeEventListener?.('voiceschanged', update);
  }, []);
  return voice;
}

/**
 * iPhones don't always say when speech is done (D-186): Safari may drop the utterance while it
 * speaks, or skip its end after a cancel. So the current one is held here, the browser is asked
 * every quarter-second whether it still speaks, and a hard limit ends it in any case.
 */
export const LISTEN_POLL_MS = 250;
/** Time for speech to start before "not speaking" counts as done. */
export const LISTEN_START_GRACE_MS = 1500;
/** The longest a reading can take: this per character at the natural pace, plus the margin. */
const LISTEN_MS_PER_CHAR = 120;
const LISTEN_MARGIN_MS = 3000;

export function listenLimitMs(text: string, slow: boolean): number {
  const rate = slow ? LISTEN_SLOW_RATE : LISTEN_RATE;
  return Math.round((Math.max(text.length, 10) * LISTEN_MS_PER_CHAR) / rate) + LISTEN_MARGIN_MS;
}

/** The reading in progress: its utterance (held so it isn't dropped) and how to end it once. */
let active: { utterance: SpeechSynthesisUtterance; finish: () => void } | null = null;

/**
 * Says `text` in English, stopping anything still being said; `onEnd` runs once, when it is done
 * or stopped, even where the browser never says so. Returns false when the browser can't speak.
 */
export function speakEnglish(
  text: string,
  voice: SpeechSynthesisVoice,
  { slow = false, onEnd }: { slow?: boolean; onEnd?: () => void } = {},
): boolean {
  const s = synth();
  if (!s) return false;
  try {
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = slow ? LISTEN_SLOW_RATE : LISTEN_RATE;

    const startedAt = Date.now();
    let heard = false;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearInterval(poll);
      window.clearTimeout(limit);
      if (active?.utterance === u) active = null;
      onEnd?.();
    };
    const poll = window.setInterval(() => {
      if (typeof s.speaking !== 'boolean') return;
      if (s.speaking) heard = true;
      else if (heard || Date.now() - startedAt >= LISTEN_START_GRACE_MS) finish();
    }, LISTEN_POLL_MS);
    const limit = window.setTimeout(finish, listenLimitMs(text, slow));
    u.onend = finish;
    u.onerror = finish;
    active = { utterance: u, finish };
    s.speak(u);
    return true;
  } catch {
    active?.finish();
    return false;
  }
}

/** Stops what is being said; its `onEnd` runs now. */
export function stopSpeaking(): void {
  active?.finish();
  try {
    synth()?.cancel();
  } catch {
    // Nothing to stop.
  }
}
