import { strings } from '../strings';

/** The buttons a text can show: `{start}`, `{know}`, `{again}` and `{dontKnow}`. */
const PLACE = /\{(start|know|again|dontKnow)\}/;

/**
 * A text that shows a button instead of describing it (D-239): each `{know}` and the like becomes a
 * small flat picture of that button, sized to the text around it, with the button's own label.
 * It is plain text, not a control. `s`: the language of the text, when it isn't the active one.
 */
export function ButtonText({ text, s = strings }: { text: string; s?: typeof strings }) {
  const labels: Record<string, string> = {
    start: s.setup.start,
    know: s.practice.know,
    again: s.practice.know,
    dontKnow: s.practice.dontKnow,
  };
  // split() with a group: texts at the even places, button names at the odd ones.
  return text.split(PLACE).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <span key={i} className={`text-btn text-btn--${part.toLowerCase()}`}>
        {labels[part]}
        {/* Green and orange have the same label: what the green one does, for who can't see it. */}
        {part === 'know' && <span className="sr-only">, {s.practice.knowCaption}</span>}
      </span>
    ),
  );
}
