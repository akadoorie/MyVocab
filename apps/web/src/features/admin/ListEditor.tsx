import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { emphasizeHint, hasBoldMarks } from '@myvocab/core';
import { adminStrings as s } from '../../strings-admin';
import { useReportDraft } from './preview-drafts';
import { useCopyText } from './ui';

/** How long a delete can be undone: long enough to notice the mistake and reach Undo (D-174). */
export const UNDO_MS = 7000;

/** Focuses the in-place edit input once, when it appears (a stable ref, so typing doesn't refocus). */
const focusOnMount = (el: HTMLInputElement | null) => el?.focus();

/**
 * The inline list editor (PRD FR-A12), used for translations, gloss, synonyms and hints.
 * Every change saves the whole list right away through `onSave` (PATCH with the item version);
 * it resolves to false when the save failed, and the list then stays as it was.
 */
export function ListEditor({
  label,
  entries,
  lang,
  dir,
  maxEntries,
  maxLength,
  onSave,
  help,
  fieldHelp,
  numbered = false,
  control,
  replacement,
  previewKey,
  addLabel = s.list.add,
  validate,
  emphasisTerm,
  typed,
  onTypedChange,
}: {
  label: string;
  entries: readonly string[];
  lang: string;
  dir: 'ltr' | 'rtl';
  maxEntries: number;
  maxLength: number;
  onSave: (next: string[]) => Promise<boolean>;
  help?: string;
  /** Help about what to type: under the new-entry field, which it describes (e.g. hints' ** marks). */
  fieldHelp?: string;
  numbered?: boolean;
  /** Shown under the help text (e.g. the literal's "Same as the parallel" checkbox). */
  control?: ReactNode;
  /** When set, shown instead of the entries and the add field. */
  replacement?: ReactNode;
  /** In the term editor: the key the list, with the entry being typed, is shown under in the preview (D-141). */
  previewKey?: string;
  /** The add button's text: "Add to draft" where the list is part of a draft (Literally, D-140). */
  addLabel?: string;
  /** Checks an entry before saving (e.g. a hint's ** marks, D-143): the problem, or null. */
  validate?: (entry: string) => string | null;
  /** Hints: the term bolded in each entry as on the card, or a note that it wasn't found (D-175). */
  emphasisTerm?: string;
  /** The new entry being typed, when the owner keeps it (a draft meaning saves it too, D-148). */
  typed?: string;
  onTypedChange?: (value: string) => void;
}) {
  const copy = useCopyText();
  // The entry just deleted: its row stays, faded, with Undo where ✕ was, for UNDO_MS (D-174).
  const [removed, setRemoved] = useState<{ entry: string; index: number; key: number } | null>(
    null,
  );
  const undoButton = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const addId = useId();
  const [ownDraft, setOwnDraft] = useState('');
  const draft = typed ?? ownDraft;
  const setDraft = onTypedChange ?? setOwnDraft;
  const [editing, setEditing] = useState<{ index: number; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // A problem with the entry being added or edited, shown in red right under its field.
  const [problem, setProblem] = useState<{ where: 'add' | number; message: string } | null>(null);
  const problemId = useId();
  const fieldHelpId = useId();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const current = useRef(entries);
  const addInput = useRef<HTMLInputElement>(null);
  // What the list will be once the entry being typed or edited is saved (for the live preview).
  const live = entries.map((e, i) =>
    editing?.index === i && editing.value.trim() ? editing.value.trim() : e,
  );
  if (replacement === undefined && draft.trim() && live.length < maxEntries)
    live.push(draft.trim());
  useReportDraft(previewKey, JSON.stringify(live) !== JSON.stringify(entries) ? live : undefined);
  useEffect(() => {
    current.current = entries;
  }, [entries]);
  useEffect(() => {
    if (!removed) return;
    // ✕ is gone with its row: the keyboard goes on from Undo, in the same place.
    undoButton.current?.focus();
    const timer = window.setTimeout(() => setRemoved(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [removed]);

  async function save(next: string[]): Promise<boolean> {
    setBusy(true);
    try {
      return await onSave(next);
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const value = draft.trim();
    if (!value || entries.length >= maxEntries) return;
    const issue = validate?.(value);
    if (issue) {
      setProblem({ where: 'add', message: issue });
      return;
    }
    if (await save([...entries, value])) setDraft('');
  }

  async function commitEdit() {
    if (!editing) return;
    const value = editing.value.trim();
    if (!value || value === entries[editing.index]) {
      setEditing(null);
      return;
    }
    const issue = validate?.(value);
    if (issue) {
      setProblem({ where: editing.index, message: issue });
      return;
    }
    const next = [...entries];
    next[editing.index] = value;
    if (await save(next)) setEditing(null);
  }

  async function remove(index: number) {
    const entry = entries[index];
    if (entry === undefined) return;
    if (!(await save(entries.filter((_, i) => i !== index)))) return;
    setRemoved({ entry, index, key: Date.now() });
  }

  function undo() {
    if (!removed) return;
    const latest = [...current.current];
    latest.splice(Math.min(removed.index, latest.length), 0, removed.entry);
    setRemoved(null);
    void save(latest);
  }

  /** A hint with neither the term nor ** marks: nothing on it is bold (D-175). */
  const termMissing = (entry: string) =>
    emphasisTerm !== undefined &&
    !hasBoldMarks(entry) &&
    !emphasizeHint(entry, emphasisTerm).some((part) => part.bold);

  /** The rows, with the deleted entry's faded row (and its Undo) where it was. */
  function withRemoved(rows: ReactNode[]): ReactNode[] {
    if (!removed) return rows;
    const placeholder = (
      <li
        key={`removed-${removed.key}`}
        data-testid="list-removed"
        className="flex items-center gap-2 rounded-[10px] border border-dashed border-border px-3 py-1 text-sm text-muted"
      >
        <span role="status" lang={lang} dir={dir} className="min-w-0 flex-1 truncate">
          {s.list.deleted(removed.entry)}
        </span>
        <button
          ref={undoButton}
          type="button"
          disabled={busy}
          onClick={undo}
          className="min-h-10 shrink-0 rounded-[8px] px-3 font-semibold text-accent hover:bg-surface hover:text-text"
        >
          {s.list.undo}
        </button>
      </li>
    );
    const at = Math.min(removed.index, rows.length);
    return [...rows.slice(0, at), placeholder, ...rows.slice(at)];
  }

  async function move(from: number, to: number) {
    if (to < 0 || to >= entries.length || from === to) return;
    const next = [...entries];
    const [entry] = next.splice(from, 1);
    next.splice(to, 0, entry!);
    await save(next);
  }

  function onEditKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setEditing(null);
    }
  }

  const iconButton =
    'flex min-h-10 min-w-10 items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text disabled:opacity-40';

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2" aria-busy={busy}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={headingId} className="font-semibold">
          {label}
        </h3>
        {replacement === undefined && (
          <span className="text-xs text-muted">
            {entries.length}/{maxEntries}
          </span>
        )}
      </div>
      {help && <p className="text-sm text-muted">{help}</p>}
      {control}

      {replacement !== undefined ? (
        replacement
      ) : entries.length === 0 && !removed ? (
        <p className="text-sm text-muted">{s.list.empty}</p>
      ) : (
        <ol className="flex flex-col gap-1.5" aria-labelledby={headingId}>
          {withRemoved(
            entries.map((entry, index) => (
              <li
                key={`${index}-${entry}`}
                onDragOver={(e) => dragFrom !== null && e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragFrom !== null) void move(dragFrom, index);
                  setDragFrom(null);
                }}
                // Narrow (under 28rem, e.g. beside the preview): the text takes the first line and the
                // buttons go together on the line under it; wider, all on one line.
                className={`@container flex flex-wrap items-center gap-1 rounded-[10px] border bg-surface-2 px-2 py-1 ${dragFrom === index ? 'border-accent' : problem?.where === index ? 'border-dontknow' : 'border-border'}`}
              >
                <button
                  type="button"
                  draggable={!busy}
                  onDragStart={() => setDragFrom(index)}
                  onDragEnd={() => setDragFrom(null)}
                  aria-label={s.list.dragHandle(entry)}
                  className={`${iconButton} hidden cursor-grab md:flex`}
                  tabIndex={-1}
                >
                  <span aria-hidden="true">⠿</span>
                </button>
                {numbered && <span className="w-6 shrink-0 text-sm text-muted">{index + 1}.</span>}
                {editing?.index === index ? (
                  <>
                    <input
                      autoComplete="off"
                      value={editing.value}
                      onChange={(e) => {
                        setEditing({ index, value: e.target.value });
                        if (problem?.where === index) setProblem(null);
                      }}
                      aria-invalid={problem?.where === index || undefined}
                      aria-describedby={problem?.where === index ? problemId : undefined}
                      onKeyDown={onEditKey}
                      maxLength={maxLength}
                      lang={lang}
                      dir="auto"
                      aria-label={s.list.editEntry(entry)}
                      ref={focusOnMount}
                      className="min-h-10 min-w-0 flex-1 rounded-[8px] border border-accent bg-surface px-2 outline-none"
                    />
                    <button
                      type="button"
                      disabled={busy || !editing.value.trim()}
                      onClick={() => void commitEdit()}
                      className="min-h-10 rounded-[8px] border border-accent px-3 text-sm font-semibold text-accent hover:bg-surface disabled:opacity-40"
                    >
                      {s.list.save}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditing(null);
                        setProblem(null);
                      }}
                      className="min-h-10 rounded-[8px] border border-border px-3 text-sm hover:border-accent disabled:opacity-40"
                    >
                      {s.list.cancel}
                    </button>
                    {problem?.where === index && (
                      <p
                        id={problemId}
                        role="alert"
                        className="basis-full px-1 pb-1 text-sm text-dontknow"
                      >
                        {problem.message}
                      </p>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing({ index, value: entry })}
                    aria-label={s.list.editEntry(entry)}
                    lang={lang}
                    dir={dir}
                    className="order-first min-h-10 min-w-0 flex-1 basis-full rounded-[8px] px-2 text-start break-words hover:bg-surface @md:order-none @md:basis-0"
                  >
                    {emphasisTerm === undefined || hasBoldMarks(entry)
                      ? entry
                      : emphasizeHint(entry, emphasisTerm).map((part, i) =>
                          part.bold ? (
                            <strong key={i} className="font-bold">
                              {part.text}
                            </strong>
                          ) : (
                            part.text
                          ),
                        )}
                  </button>
                )}
                {editing?.index !== index && (
                  <div className="ms-auto flex shrink-0 items-center">
                    <button
                      type="button"
                      disabled={busy || index === 0}
                      onClick={() => void move(index, index - 1)}
                      aria-label={s.list.moveUp(entry)}
                      className={iconButton}
                    >
                      <span aria-hidden="true">↑</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || index === entries.length - 1}
                      onClick={() => void move(index, index + 1)}
                      aria-label={s.list.moveDown(entry)}
                      className={iconButton}
                    >
                      <span aria-hidden="true">↓</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copy(entry)}
                      aria-label={s.list.copyEntry(entry)}
                      title={s.list.copyEntry(entry)}
                      className={iconButton}
                    >
                      <span aria-hidden="true">⧉</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(index)}
                      aria-label={s.list.deleteEntry(entry)}
                      className={`${iconButton} hover:text-dontknow`}
                    >
                      <span aria-hidden="true">✕</span>
                    </button>
                  </div>
                )}
                {editing?.index !== index && termMissing(entry) && (
                  <p className="basis-full px-2 pb-1 text-xs text-muted">{s.list.termNotFound}</p>
                )}
              </li>
            )),
          )}
        </ol>
      )}

      {replacement !== undefined ? null : entries.length < maxEntries ? (
        // The buttons keep their words on one line and go under the field when it gets narrow.
        <div className="flex flex-wrap gap-2">
          <label htmlFor={addId} className="sr-only">
            {s.list.addPlaceholder(label)}
          </label>
          <input
            ref={addInput}
            autoComplete="off"
            id={addId}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (problem?.where === 'add') setProblem(null);
            }}
            aria-invalid={problem?.where === 'add' || undefined}
            aria-describedby={
              [problem?.where === 'add' ? problemId : '', fieldHelp ? fieldHelpId : '']
                .filter(Boolean)
                .join(' ') || undefined
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void add();
              }
            }}
            maxLength={maxLength}
            lang={lang}
            dir="auto"
            placeholder={s.list.newEntry}
            disabled={busy}
            className="min-h-11 min-w-0 flex-[1_1_12rem] rounded-[10px] border border-border bg-surface-2 aria-invalid:border-dontknow px-3 outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          {/* The two buttons stay together: beside the field, or under it as a pair. */}
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={busy || !draft.trim()}
              onClick={() => void add()}
              className="min-h-11 shrink-0 rounded-[10px] border border-border px-4 whitespace-nowrap hover:border-accent disabled:opacity-40"
            >
              {addLabel}
            </button>
            {/* Empties the new-entry field in one click, and puts the cursor back in it. */}
            <button
              type="button"
              disabled={busy || draft.length === 0}
              onClick={() => {
                setDraft('');
                if (problem?.where === 'add') setProblem(null);
                addInput.current?.focus();
              }}
              aria-label={s.list.cancelNew(label)}
              className="min-h-11 shrink-0 rounded-[10px] border border-border px-4 whitespace-nowrap hover:border-accent disabled:opacity-40"
            >
              {s.list.cancel}
            </button>
          </div>
          {problem?.where === 'add' && (
            <p id={problemId} role="alert" className="basis-full text-sm text-dontknow">
              {problem.message}
            </p>
          )}
          {fieldHelp && (
            <p id={fieldHelpId} className="basis-full text-sm text-muted">
              {fieldHelp}
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">{s.list.full(maxEntries)}</p>
      )}
    </section>
  );
}
