import { vi } from 'vitest';

/** A stand-in for the browser's speech (Web Speech API): records what is said (D-184). */
export class FakeUtterance {
  voice: SpeechSynthesisVoice | null = null;
  lang = '';
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

export const voice = (lang: string, name = lang, isDefault = false) =>
  ({ lang, name, default: isDefault, localService: true, voiceURI: name }) as SpeechSynthesisVoice;

export function fakeSpeech(voices: SpeechSynthesisVoice[] = [voice('en-GB'), voice('en-US')]) {
  const spoken: FakeUtterance[] = [];
  const synth = {
    /** Whether it is speaking, as the browser reports it; a test sets it. */
    speaking: false,
    getVoices: () => voices,
    speak: vi.fn((u: FakeUtterance) => void spoken.push(u)),
    cancel: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return { spoken, synth };
}
