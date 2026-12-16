import { useEffect, useRef, useState } from 'react';
import { CardLight, CardShape, DirectionLabel } from '../components/CardShape';
import { Deck } from '../components/Deck';
import { FlipIcon } from '../components/Icons';
import { useCardTurn } from '../lib/card-turn';
import { useKeptState } from '../lib/kept-state';
import { readFlag, writeFlag } from '../lib/storage';
import { strings } from '../strings';

/** Sent when the card is first flipped on this visit to Home: Start shines once (D-264). */
export const DEMO_FIRST_FLIP = 'myvocab:demo-first-flip';
/** Remembered on the device: this visitor has flipped the card before. */
const FLIPPED_KEY = 'myvocab.demoFlipped';
/** How often the front's Flip button pulses: often until the card is first flipped, then once a
    minute, so it keeps saying it turns without nagging (D-264). */
const PULSE_FIRST_MS = 4_000;
const PULSE_LATER_MS = 60_000;

/** Left on its back this long with the screen untouched, the card turns to its front (D-255). */
const BACK_TO_FRONT_MS = 20_000;
/** A touch, a click, a key or a scroll starts the wait again; moving the mouse doesn't. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll'] as const;

/**
 * A guest's first look at the app: a card to flip, on a small deck. Its word is a generic example,
 * never real vocabulary (PRD §9.7). Laid out like the practice's card in every language: the
 * direction at the top left, Flip at the bottom right. It turns when pressed, and
 * back to its front by itself, silently, when left alone.
 */
export function DemoCard() {
  const [flipped, setFlipped] = useKeptState('demo.flipped', false);
  const [flippedBefore, setFlippedBefore] = useState(() => readFlag('local', FLIPPED_KEY));
  // Each pulse remounts the button, so its one-shot animation plays again; 0 is none yet.
  const [pulse, setPulse] = useState(() => (flippedBefore ? 0 : 1));
  const shone = useRef(false);
  const cardBox = useRef<HTMLButtonElement>(null);
  useCardTurn({ enabled: true, side: flipped ? 'back' : 'front', cardKey: 'demo', box: cardBox });
  useEffect(() => {
    if (flipped) return;
    const id = window.setInterval(
      () => setPulse((n) => n + 1),
      flippedBefore ? PULSE_LATER_MS : PULSE_FIRST_MS,
    );
    return () => window.clearInterval(id);
  }, [flipped, flippedBefore]);
  const flip = () => {
    setFlipped((f) => !f);
    if (!flippedBefore) {
      writeFlag('local', FLIPPED_KEY);
      setFlippedBefore(true);
    }
    if (!shone.current) {
      shone.current = true;
      window.dispatchEvent(new Event(DEMO_FIRST_FLIP));
    }
  };
  useEffect(() => {
    if (!flipped) return;
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setFlipped(false), BACK_TO_FRONT_MS);
    };
    wait();
    const options = { capture: true, passive: true };
    for (const type of ACTIVITY_EVENTS) document.addEventListener(type, wait, options);
    return () => {
      window.clearTimeout(timer);
      for (const type of ACTIVITY_EVENTS) document.removeEventListener(type, wait, options);
    };
  }, [flipped, setFlipped]);
  const face = (side: 'front' | 'back') => (
    <span
      className={`demo-card__face demo-card__${side}`}
      aria-hidden={flipped !== (side === 'back')}
    >
      <CardShape side={side} />
      <span className="chip justify-self-start">
        <DirectionLabel from="en" to="he" side={side} />
      </span>
      {side === 'front' ? (
        <span lang="en" className="demo-card__word">
          gloss
        </span>
      ) : (
        <span lang="he" dir="rtl" className="demo-card__word">
          פירוש; ברק
        </span>
      )}
      <span className="flex items-center justify-between gap-3 text-base text-muted md:text-[1.0625rem]">
        {/* In the app's language, inside a left-to-right card: its own direction. */}
        <span dir="auto" className="text-start">
          {side === 'front' ? strings.landing.demoFront : strings.landing.demoBack}
        </span>
        {side === 'front' ? (
          <span
            key={pulse}
            className={`demo-card__flip ${pulse > 0 ? 'is-pulsing' : ''}`}
            aria-hidden="true"
          >
            <FlipIcon />
          </span>
        ) : (
          <span className="demo-card__flip" aria-hidden="true">
            <FlipIcon />
          </span>
        )}
      </span>
      <CardLight side={side} />
    </span>
  );
  return (
    <Deck edges={4} className="demo-deck">
      <button
        type="button"
        dir="ltr"
        data-testid="demo-card"
        data-side={flipped ? 'back' : 'front'}
        data-sound="flip"
        onClick={flip}
        className="demo-card"
        ref={cardBox}
      >
        <span className="demo-card__turn" data-card-turn>
          {face('front')}
          {face('back')}
        </span>
      </button>
    </Deck>
  );
}
