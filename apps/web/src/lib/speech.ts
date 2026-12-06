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
 * Says `text` in English, stopping anything still being said; `onEnd` runs when it is done (or
 * stopped). Returns false when the browser can't speak.
 */
export function speakEnglish(
  text: string,
  voice: SpeechSynthesisVoice,
  { slow = false, onEnd }: { slow?: boolean; onEnd?: () => void } = {},
): boolean {
  const s = synth();
  if (!s) return false;
  try {
    s.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = slow ? LISTEN_SLOW_RATE : LISTEN_RATE;
    if (onEnd) {
      u.onend = onEnd;
      u.onerror = onEnd;
    }
    s.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  try {
    synth()?.cancel();
  } catch {
    // Nothing to stop.
  }
}
