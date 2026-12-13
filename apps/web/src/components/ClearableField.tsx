import { cloneElement, useRef, type ReactElement } from 'react';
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

/**
 * A text field with a ✕ at its end (on the left in Hebrew) while it has text (D-268). One click
 * empties it and leaves the cursor in it. The ✕ isn't a Tab stop: the keyboard has Backspace.
 * `className` places the field (the box takes the field's place in the layout); `quiet` shows the
 * ✕ only on pointing or focus, for fields that read as plain text until then.
 */
export function Clearable({
  children,
  className = '',
  label,
  quiet = false,
  top = false,
  beside = false,
  off = false,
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
  /** Without the ✕ (the old term editor keeps its fields as they were). */
  off?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  if (off) return children;
  const field = children.props;
  const filled = String(field.value ?? '') !== '' && !field.disabled && !field.readOnly;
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
      {beside || !filled
        ? children
        : cloneElement(children, { className: `${field.className ?? ''} pe-9!` })}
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
