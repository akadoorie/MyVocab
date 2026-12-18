import type { AdminLanguage } from '@myvocab/contracts';
import { useId } from 'react';
import { adminStrings as s } from '../../../strings-admin';
import { useIsDirectionOff } from '../term-parts';
import { inputClass } from '../ui';

/** Above this many choices, a dropdown instead of buttons. */
const CHOICES_MAX = 6;

/**
 * "Translations into" (D-293, was the card tabs of D-153): the language whose translations and gloss
 * each meaning shows under the term's own part, and whose card the preview shows; last, the gloss
 * card in the term's own language. Each is marked ready or empty; inactive languages (D-027) and
 * directions that are off (D-259) are marked too.
 */
export function LanguageSwitch({
  own,
  options,
  target,
  ready,
  onChoose,
}: {
  own: AdminLanguage;
  /** The other languages, then the term's own (the gloss card). */
  options: AdminLanguage[];
  target: AdminLanguage;
  ready: (code: string) => boolean;
  onChoose: (code: string) => void;
}) {
  const id = useId();
  const labelId = useId();
  const isOff = useIsDirectionOff();
  const mark = (l: AdminLanguage) =>
    !l.isActive ? s.editor.previewInactive : isOff(own, l) ? s.editor.previewOff : null;
  const name = (l: AdminLanguage) =>
    `${l === own ? s.editor.glossCard(l.name) : l.name}${mark(l) ? ` (${mark(l)})` : ''}`;
  if (options.length > CHOICES_MAX) {
    return (
      <div className="flex items-center gap-3 border-b border-border pb-3">
        <label htmlFor={id} className="text-sm text-muted">
          {s.editor.switchLabel}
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
      aria-labelledby={labelId}
      className="flex flex-wrap items-center gap-x-1 border-b border-border"
    >
      {/* On its own line on a phone, so the choices have the width. */}
      <span id={labelId} className="w-full pt-2 text-sm text-muted md:me-1.5 md:w-auto md:pt-0">
        {s.editor.switchLabel}
      </span>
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
