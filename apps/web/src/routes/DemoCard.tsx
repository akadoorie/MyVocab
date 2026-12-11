import { useEffect } from 'react';
import { CardShape, DirectionLabel } from '../components/CardShape';
import { Deck } from '../components/Deck';
import { FlipIcon } from '../components/Icons';
import { useKeptState } from '../lib/kept-state';
import { strings } from '../strings';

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
          flip
        </span>
      ) : (
        <span lang="he" dir="rtl" className="demo-card__word">
          להפוך
        </span>
      )}
      <span className="flex items-center justify-between gap-3 text-sm text-muted md:text-base">
        {/* In the app's language, inside a left-to-right card: its own direction, so the Hebrew
            parentheses face the right way. */}
        <span dir="auto" className="text-start">
          {side === 'front' ? strings.landing.demoFront : strings.landing.demoBack}
        </span>
        <span className="demo-card__flip" aria-hidden="true">
          <FlipIcon />
        </span>
      </span>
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
        onClick={() => setFlipped((f) => !f)}
        className="demo-card"
      >
        <span className="demo-card__turn">
          {face('front')}
          {face('back')}
        </span>
      </button>
    </Deck>
  );
}
