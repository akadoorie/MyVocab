import { CardShape, DirectionLabel } from '../components/CardShape';
import { Deck } from '../components/Deck';
import { FlipIcon } from '../components/Icons';
import { useKeptState } from '../lib/kept-state';
import { strings } from '../strings';

/**
 * A guest's first look at the app: a card to flip, on a small deck. Its word is a generic example,
 * never real vocabulary (PRD §9.7). Laid out like the practice's card in every language: the
 * direction at the top left, Flip at the bottom right. It turns only when pressed.
 */
export function DemoCard() {
  const [flipped, setFlipped] = useKeptState('demo.flipped', false);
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
        {side === 'front' ? (
          <span dir="auto">{strings.landing.demoTap}</span>
        ) : (
          // The example is in the card's own language, whatever the app's.
          <span lang="en" className="text-start">
            <b className="text-text">Flip</b> the card to see the other side.
          </span>
        )}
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
