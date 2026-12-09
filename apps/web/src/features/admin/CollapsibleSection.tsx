import { useId, type ReactNode } from 'react';
import { adminStrings as s } from '../../strings-admin';

/**
 * A term editor section that opens and closes (D-150). Closed, its row shows the title, a summary
 * of what is inside, and marks for warnings and unsaved edits; the whole row (and the arrow on the
 * right) opens it. Closing only hides the content: its fields stay, with anything typed in them.
 */
export function CollapsibleSection({
  title,
  level = 2,
  summary,
  open,
  onToggle,
  warnings = 0,
  unsaved = false,
  actions,
  beside,
  titleHint,
  testId,
  children,
}: {
  title: string;
  /** The heading level: 2 for the editor's sections, 3 for a meaning (under "Meanings"). */
  level?: 2 | 3;
  /** What is inside, shown in the row while closed (cut after two lines). */
  summary: ReactNode;
  open: boolean;
  onToggle: () => void;
  /** Warnings that point at this section. */
  warnings?: number;
  /** Edits in it that aren't saved yet. */
  unsaved?: boolean;
  /** Buttons in the row next to the title (a meaning's ↑ ↓); they don't open the section. */
  actions?: ReactNode;
  /**
   * Shown next to the title while closed, outside the toggle (a meaning's links to its terms,
   * D-151); the summary then goes on a line of its own under them.
   */
  beside?: ReactNode;
  /** A tooltip on the title. */
  titleHint?: string;
  testId?: string;
  children: ReactNode;
}) {
  const contentId = useId();
  const summaryId = useId();
  const split = !open && beside !== undefined;
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <section
      aria-label={title}
      data-testid={testId}
      className="rounded-[14px] border border-border bg-surface"
    >
      <div className="flex items-start gap-1 px-5 py-3">
        <div
          className={`min-w-0 flex-1 ${split ? 'flex flex-col items-start md:flex-row md:gap-3' : ''}`}
        >
          <Heading className={split ? 'shrink-0' : ''}>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={contentId}
              aria-describedby={split ? summaryId : undefined}
              onClick={onToggle}
              className={`flex min-h-11 w-full cursor-pointer flex-col items-start gap-1 py-1 text-start md:flex-row md:gap-3 ${split ? 'justify-center md:items-center md:justify-start' : 'md:items-baseline'}`}
            >
              <span className="flex shrink-0 flex-wrap items-center gap-2">
                <span
                  title={titleHint}
                  className={`font-semibold text-hint ${level === 2 ? 'text-lg' : 'text-base'}`}
                >
                  {title}
                </span>
                {warnings > 0 && (
                  <span className="rounded-full border border-hint px-2 text-xs text-hint">
                    <span aria-hidden="true">⚠ {warnings}</span>
                    <span className="sr-only">{s.editor.sectionWarnings(warnings)}</span>
                  </span>
                )}
                {unsaved && (
                  <span className="rounded-full bg-again px-2 text-xs font-semibold text-[#1c1407]">
                    {s.editor.sectionUnsaved}
                  </span>
                )}
              </span>
              {!open && !split && (
                <span className="line-clamp-2 min-w-0 text-sm font-normal text-muted">
                  {summary}
                </span>
              )}
            </button>
          </Heading>
          {split && <div className="min-w-0 py-1">{beside}</div>}
        </div>
        {actions}
        {/* The arrow: the same toggle, for the eye and the mouse (the row button has the name). */}
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onToggle}
          className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text"
        >
          <span className={`text-lg transition-transform ${open ? 'rotate-180' : ''}`}>⌄</span>
        </button>
      </div>
      {/* The same toggle for the mouse, like the arrow; the row button has it as its description. */}
      {split && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onToggle}
          className="-mt-2 block w-full cursor-pointer px-5 pb-4 text-start"
        >
          <span id={summaryId} className="line-clamp-2 text-sm text-muted">
            {summary}
          </span>
        </button>
      )}
      {/* `hidden` keeps the fields (and what is typed in them) while closed. */}
      <div id={contentId} hidden={!open}>
        <div className="px-5 pb-5">{children}</div>
      </div>
    </section>
  );
}
