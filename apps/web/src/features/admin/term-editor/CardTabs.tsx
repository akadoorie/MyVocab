import type { AdminLanguage } from '@myvocab/contracts';
import { useId } from 'react';
import { adminStrings as s } from '../../../strings-admin';
import { useIsDirectionOff } from '../term-parts';
import { inputClass } from '../ui';

/** Above this many cards, a dropdown instead of tabs. */
const TABS_MAX = 6;

/**
 * Which of the term's cards the page shows and edits (D-153): into each other language, then the
 * gloss card in its own; each marked ready or empty, inactive languages (D-027) and directions that
 * are off (D-259) marked too.
 */
export function CardTabs({
  own,
  options,
  target,
  ready,
  onChoose,
}: {
  own: AdminLanguage;
  options: AdminLanguage[];
  target: AdminLanguage;
  ready: (code: string) => boolean;
  onChoose: (code: string) => void;
}) {
  const id = useId();
  const isOff = useIsDirectionOff();
  const mark = (l: AdminLanguage) =>
    !l.isActive ? s.editor.previewInactive : isOff(own, l) ? s.editor.previewOff : null;
  const name = (l: AdminLanguage) =>
    `${s.editor.cardInto(l.name)}${mark(l) ? ` (${mark(l)})` : ''}`;
  if (options.length > TABS_MAX) {
    return (
      <div className="flex items-center gap-3 border-b border-border pb-3">
        <label htmlFor={id} className="text-sm text-muted">
          {s.editor.card}
        </label>
        <select
          id={id}
          value={target.code}
          onChange={(e) => onChoose(e.target.value)}
          className={`${inputClass} w-auto`}
        >
          {options.map((l) => (
            <option key={l.code} value={l.code}>
              {`${name(l)} ${ready(l.code) ? '✓' : `· ${s.editor.cardEmpty}`}`}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={s.editor.previewAnswerIn}
      className="flex flex-wrap gap-1 border-b border-border"
    >
      {options.map((l) => {
        const on = l.code === target.code;
        const isReady = ready(l.code);
        return (
          <button
            key={l.code}
            type="button"
            aria-pressed={on}
            aria-label={`${name(l)}, ${isReady ? s.editor.previewReady : s.editor.cardEmpty}`}
            onClick={() => onChoose(l.code)}
            className={`-mb-px min-h-11 border-b-2 px-3.5 ${on ? 'border-accent font-semibold' : 'border-transparent text-muted hover:text-text'}`}
          >
            {name(l)}{' '}
            <span className={isReady ? 'text-know' : 'font-normal text-muted'}>
              {isReady ? '✓' : s.editor.cardEmpty}
            </span>
          </button>
        );
      })}
    </div>
  );
}
