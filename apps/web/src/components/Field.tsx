import { useId, type ReactNode } from 'react';
import { strings } from '../strings';

/** A start-card box (PRD §9.5): one height, so every field lines up with its neighbours (D-056). */
const BOX = 'h-12 w-full min-w-0 rounded-[10px] bg-surface-2 border text-text transition-colors';
const edge = (isDefault: boolean) => (isDefault ? 'border-border' : 'border-accent');

/**
 * A start-card field (PRD FR-L3, §9.5). Its value says what it is, so its label is for screen
 * readers only. A value the learner changed gets the violet outline.
 */
export function Field({
  label,
  isDefault,
  children,
}: {
  label: string;
  isDefault: boolean;
  children: (props: { id: string; className: string }) => ReactNode;
}) {
  const id = useId();
  const className = [
    BOX,
    edge(isDefault),
    // Fields side by side: smaller text and padding up to the wide layout (phones and the
    // tablet's narrow card), so a longer choice like the sample set isn't cut off.
    'px-3 text-base max-lg:px-2 max-lg:text-sm',
    'outline-none focus-visible:ring-2 focus-visible:ring-accent',
  ].join(' ');
  return (
    <div className="relative min-w-0" data-default={isDefault}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      {children({ id, className })}
    </div>
  );
}

/**
 * Cards per practice: − and + step through the amounts on offer, each button large enough for a
 * finger. At either end its button greys out but keeps the focus. It follows the page direction.
 */
export function Stepper({
  label,
  values,
  value,
  onChange,
  isDefault,
}: {
  label: string;
  /** The amounts that can be chosen now, rising (those above the available count are left out). */
  values: readonly number[];
  value: number;
  onChange: (v: number) => void;
  isDefault: boolean;
}) {
  const at = values.indexOf(value);
  const button = (name: string, sign: string, to: number | undefined) => (
    <button
      type="button"
      aria-label={name}
      aria-disabled={to === undefined}
      data-sound={to === undefined ? 'none' : undefined}
      onClick={() => {
        if (to !== undefined) onChange(to);
      }}
      className="grid place-items-center rounded-[9px] text-2xl leading-none text-accent transition-colors hover:text-text aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:opacity-35"
    >
      <span aria-hidden="true">{sign}</span>
    </button>
  );
  return (
    <div
      role="group"
      aria-label={label}
      data-default={isDefault}
      className={`${BOX} ${edge(isDefault)} grid grid-cols-[minmax(0,44px)_minmax(1.75rem,1fr)_minmax(0,44px)]`}
    >
      {button(strings.setup.fewerCards, '−', values[at - 1])}
      <output className="grid place-items-center font-semibold tabular-nums">{value}</output>
      {button(strings.setup.moreCards, '+', values[at + 1])}
    </div>
  );
}
