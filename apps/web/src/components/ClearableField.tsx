import { cloneElement, useRef, type ReactElement, type ReactNode } from 'react';
import { strings } from '../strings';

/** The props of a text field that the ✕ reads (and the room it adds for itself). */
type FieldProps = {
  value?: string | number | readonly string[];
  className?: string;
  dir?: string;
  disabled?: boolean;
  readOnly?: boolean;
  'aria-label'?: string;
};

/**
 * Empties a field as if its text had been deleted by hand: the field's own onChange runs, so
 * whatever typing does (an unsaved change, a new search) happens here too. The focus stays in it.
 */
export function clearField(field: HTMLInputElement | HTMLTextAreaElement) {
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, '');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}

/** Shown only when pointing at the field or typing in it; always on touch screens. */
const QUIET =
  'opacity-0 group-hover/clear:opacity-100 group-focus-within/clear:opacity-100 [@media(hover:none)]:opacity-100';

/** Room at the field's end for its ✕ and tools, by how many 2rem buttons sit there. */
const ROOM = ['', 'pe-9!', 'pe-[4.25rem]!', 'pe-[6.25rem]!', 'pe-[8.25rem]!'];

/**
 * A text field with a ✕ at its end (on the left in Hebrew) while it has text (D-268). One click
 * empties it and leaves the cursor in it. The ✕ isn't a Tab stop: the keyboard has Backspace.
 * `className` places the field (the box takes the field's place in the layout); `quiet` shows the
 * ✕ only on pointing or focus, for fields that read as plain text until then. `tools` (copy, move,
 * remove) sit inside the field's end too, just before the ✕, so the field keeps its full width.
 */
export function Clearable({
  children,
  className = '',
  label,
  quiet = false,
  top = false,
  beside = false,
  off = false,
  tools,
  toolCount = 0,
}: {
  children: ReactElement<FieldProps>;
  className?: string;
  /** The field's name, when it has no aria-label of its own. */
  label?: string;
  quiet?: boolean;
  /** At the top end instead of the middle: for a field that grows to several lines. */
  top?: boolean;
  /** Just after the field instead of inside it: for a field as wide as its text. */
  beside?: boolean;
  /** Without the ✕ (a list's existing lines, D-268). */
  off?: boolean;
  /** Buttons inside the field's end, before the ✕; `toolCount` says how many, for their room. */
  tools?: ReactNode;
  toolCount?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  if (off && !tools) return children;
  const field = children.props;
  const filled = !off && String(field.value ?? '') !== '' && !field.disabled && !field.readOnly;
  const room = beside ? 0 : (tools ? toolCount : 0) + (filled ? 1 : 0);
  const name = label ?? field['aria-label'];
  const text = name ? strings.field.clearNamed(name) : strings.field.clear;
  return (
    // The box has the field's direction, so the ✕ is at the end of the text, not of the page.
    <div
      ref={box}
      dir={field.dir}
      className={`group/clear ${beside ? 'inline-flex items-center' : 'relative'} ${className}`}
    >
      {/* Room for the ✕ only while it shows, so an empty field's placeholder keeps its width. */}
      {room === 0
        ? children
        : cloneElement(children, { className: `${field.className ?? ''} ${ROOM[room]}` })}
      {tools && !beside && (
        <span
          className={`absolute flex ${filled ? 'end-9' : 'end-1'} ${top ? 'top-0.5' : 'top-1/2 -translate-y-1/2'}`}
        >
          {tools}
        </span>
      )}
      {filled && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={text}
          title={text}
          data-clear
          // The focus stays in the field (a field that saves when left isn't left).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const el = box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
              'input, textarea',
            );
            if (el) clearField(el);
          }}
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted transition-opacity hover:bg-white/10 hover:text-text ${beside ? '' : top ? 'absolute end-1 top-0.5' : 'absolute end-1 top-1/2 -translate-y-1/2'} ${quiet ? QUIET : ''}`}
        >
          <svg
            viewBox="0 0 24 24"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}
    </div>
  );
}
