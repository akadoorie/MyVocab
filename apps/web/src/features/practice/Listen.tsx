import { useEffect, useRef, useState } from 'react';
import { ListenIcon } from '../../components/Icons';
import { speakEnglish, stopSpeaking, useEnglishVoice } from '../../lib/speech';
import { strings } from '../../strings';
import type { CardView } from './card-view';

const ENGLISH = /^en([-_]|$)/i;

/**
 * What the speaker on one face of the card reads (D-184), or null for no button: English only. An
 * English term is read on both faces; an English answer (a Hebrew → English card) on the back only:
 * every meaning's translations in order ("tall, high"). Hints and synonyms aren't read.
 */
export function listenText(card: CardView, face: 'front' | 'back'): string | null {
  if (ENGLISH.test(card.direction.langSource)) return card.front.text.trim() || null;
  if (face === 'front' || !ENGLISH.test(card.direction.langTarget)) return null;
  if (card.back.kind !== 'translation') return null;
  const words = card.back.meanings.flatMap((m) => m.translations).filter((t) => t.trim());
  return words.length > 0 ? words.join(', ') : null;
}

/**
 * The speaker in the card's top row, beside the bookmark and the same size (D-184). A tap reads the
 * text at a natural pace while an accent circle shows behind it and the waves pulse (D-185); a tap while it still speaks reads it again, slower.
 * The pulse ends when the speech does, also where the browser never says so (D-186).
 * It speaks even with the sound switch off: a tap on it asks for exactly this. Keyboard: L.
 */
export function ListenButton({ text }: { text: string }) {
  const voice = useEnglishVoice();
  const [speaking, setSpeaking] = useState(false);
  // Only the latest reading ends the pulse: stopping one to start the next also "ends" it.
  const reading = useRef(0);

  // A new card (or leaving it) stops what this button was saying.
  useEffect(
    () => () => {
      if (reading.current > 0) stopSpeaking();
    },
    [text],
  );

  if (!voice) return null;
  const listen = () => {
    const id = ++reading.current;
    const started = speakEnglish(text, voice, {
      slow: speaking,
      onEnd: () => {
        if (reading.current === id) setSpeaking(false);
      },
    });
    setSpeaking(started);
  };
  return (
    <button
      type="button"
      data-listen
      // The voice is its sound: no click before it (D-212).
      data-sound="none"
      aria-label={strings.card.listen}
      title={`${strings.card.listen} (L)`}
      onClick={(e) => {
        e.stopPropagation();
        listen();
      }}
      className={`listen flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
        speaking ? 'is-speaking text-white' : 'text-muted hover:text-text'
      }`}
    >
      <ListenIcon />
    </button>
  );
}
