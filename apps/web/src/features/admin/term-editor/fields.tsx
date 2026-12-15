import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Clearable } from '../../../components/ClearableField';

/** The small parts the term editor's fields are made of (D-242). */

/** Keeps English placeholder text readable in a right-to-left field (its brackets and dots stay put). */
export const ltrText = (text: string) => `‎${text}‎`;

/** Shown only when pointing at the line or with the keyboard in it; always on touch screens. */
const QUIET =
  'opacity-0 group-hover/entry:opacity-100 group-focus-within/entry:opacity-100 [@media(hover:none)]:opacity-100';

export function ToolButton({
  label,
  onClick,
  disabled = false,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`inline-grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent ${danger ? 'hover:text-dontknow' : 'enabled:hover:text-text'}`}
    >
      {children}
    </button>
  );
}

/** A line icon, 24×24, in the button's colour. */
export function ToolIcon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * The tools of a line (move, copy, remove), for a TextField's `tools`: inside the field's end, so
 * every field keeps its full width; shown when pointing at the line or in it.
 */
export function LineTools({ children }: { children: ReactNode }) {
  return <span className={`flex shrink-0 transition-opacity ${QUIET}`}>{children}</span>;
}

/**
 * One field: its label, then the field itself. `field` names it for the card (a focused field is
 * outlined there, a click there comes here); `tip` says what the label means.
 */
export function Row({
  field,
  label,
  labelFor,
  tip,
  children,
}: {
  field: string;
  label: string;
  labelFor?: string;
  tip?: string;
  children: ReactNode;
}) {
  const tipId = useId();
  const className = `pt-1.5 text-sm text-muted ${tip ? 'cursor-help' : ''}`;
  return (
    <div className="group/row grid items-start gap-x-2.5 py-1 md:grid-cols-[7.5rem_minmax(0,1fr)]">
      <div>
        {labelFor ? (
          <label htmlFor={labelFor} title={tip} className={`inline-block ${className}`}>
            {label}
          </label>
        ) : (
          <p title={tip} aria-describedby={tip ? tipId : undefined} className={className}>
            {label}
          </p>
        )}
        {tip && (
          <span id={tipId} className="sr-only">
            {tip}
          </span>
        )}
      </div>
      <div data-field={field} className="min-w-0">
        {children}
      </div>
    </div>
  );
}

const growsByItself = () =>
  typeof CSS !== 'undefined' && (CSS.supports?.('field-sizing', 'content') ?? false);

/** Text edited in place: a light frame shows where it is, pointing at it fills it; grows with the text. */
export function TextField({
  id,
  label,
  value,
  onChange,
  onEnter,
  lang,
  dir,
  placeholder,
  maxLength,
  clearable = true,
  tools,
  toolCount = 0,
  onBlur,
  onEscape,
  textClass = '',
}: {
  id?: string;
  /** Its name, when no visible label points at it. */
  label?: string;
  value: string;
  onChange: (value: string) => void;
  /** Enter never adds a line: it does this, or leaves the field. */
  onEnter?: () => void;
  lang: string;
  dir: 'ltr' | 'rtl';
  placeholder?: string;
  maxLength: number;
  /** With the ✕ that empties it (D-268); not where the line has its own × that removes it. */
  clearable?: boolean;
  /** LineTools inside the field's end; `toolCount` says how many buttons, for their room. */
  tools?: ReactNode;
  toolCount?: number;
  /** On leaving the field (quick terms save there, D-277). */
  onBlur?: () => void;
  /** Esc: e.g. puts back the saved text. */
  onEscape?: () => void;
  /** More classes for the text, e.g. `font-semibold`. */
  textClass?: string;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  // Browsers without `field-sizing` (Firefox): the height follows the text.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el || growsByItself()) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <Clearable
      quiet
      top
      off={!clearable}
      tools={tools}
      toolCount={toolCount}
      className="w-full min-w-0"
    >
      <textarea
        ref={area}
        id={id}
        aria-label={label}
        rows={1}
        lang={lang}
        dir={dir}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder === undefined ? undefined : ltrText(placeholder)}
        onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onEscape) {
            e.preventDefault();
            onEscape();
            return;
          }
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (onEnter) onEnter();
          else e.currentTarget.blur();
        }}
        className={`block field-sizing-content min-h-9 w-full resize-none rounded-md border border-border/75 bg-surface-2/35 px-2.5 py-1.5 leading-snug outline-none! group-hover/row:bg-surface-2 focus:border-accent focus:bg-surface-2 ${textClass}`}
      />
    </Clearable>
  );
}

/** The box around chips or words and their "Add…" field. */
export function ChipBox({ dir, children }: { dir: 'ltr' | 'rtl'; children: ReactNode }) {
  return (
    <div
      dir={dir}
      className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-border/75 bg-surface-2/35 px-1 py-0.5 group-hover/row:bg-surface-2 focus-within:border-accent focus-within:bg-surface-2"
    >
      {children}
    </div>
  );
}

export const bareInput = 'min-h-8 w-full bg-transparent px-1.5 outline-none! disabled:opacity-60';

/**
 * A button that opens a small panel under it. It closes with Escape (back to the button), a click
 * elsewhere, or when something in it calls `close`.
 */
export function PopPanel({
  label,
  trigger,
  align = 'start',
  children,
}: {
  label: string;
  trigger: ReactNode;
  align?: 'start' | 'end';
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // A click on the card is inside its own frame: the page only sees that it lost the focus.
    const left = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    window.addEventListener('blur', left);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', left);
    };
  }, [open]);
  return (
    <span ref={box} className="relative inline-flex">
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-grid h-9 min-w-9 place-items-center rounded-md text-lg leading-none text-muted hover:bg-surface-2 hover:text-text"
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className={`absolute top-full z-30 mt-1 grid max-h-80 min-w-60 overflow-y-auto rounded-lg border border-border bg-surface-2 p-1.5 text-sm shadow-lg shadow-black/40 ${align === 'end' ? 'end-0' : 'start-0'}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}
