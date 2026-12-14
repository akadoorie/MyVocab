import { useLayoutEffect, useRef, useState } from 'react';
import { adminStrings as s } from '../../../strings-admin';
import { useCopyText } from '../ui';
import { LineTools, TextField, ToolButton } from './fields';
import { moved, sameText } from './term-draft';

/**
 * Hints, or Literally: one line each, edited in place, with an empty line at the end for the next
 * one. A line moves by dragging its ⠿, or with ↑ ↓ on it.
 */
export function TextList({
  label,
  entries,
  onChange,
  lang,
  dir,
  placeholder,
  max,
  maxLength,
  typed,
  onTyped,
  note,
}: {
  label: string;
  entries: string[];
  onChange: (next: string[]) => void;
  lang: string;
  dir: 'ltr' | 'rtl';
  placeholder: string;
  max: number;
  maxLength: number;
  /** The next entry, typed but not added yet. */
  typed: string;
  onTyped: (value: string) => void;
  /** Something to say under an entry. */
  note?: (entry: string) => string | null;
}) {
  const copy = useCopyText();
  const list = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  // The keyboard stays on the line it moved, or goes on from the one it removed.
  const focusNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    list.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  }, [entries]);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= entries.length || from === to) return;
    onChange(moved(entries, from, to));
  };
  const addField = () =>
    list.current?.querySelector<HTMLElement>('[data-add] textarea')?.focus({ preventScroll: true });
  const add = () => {
    const entry = typed.trim();
    if (!entry) return;
    if (!entries.some((e) => sameText(e, entry))) onChange([...entries, entry]);
    onTyped('');
  };

  return (
    <div ref={list} className="flex flex-col gap-2">
      {entries.map((entry, i) => {
        const text = note?.(entry);
        return (
          <div
            // By place: an entry is edited in place, so its text can't be its key.
            key={i}
            data-entry={i}
            onDragOver={(e) => dragged !== null && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged !== null) move(dragged, i);
              setDragged(null);
            }}
            className={`group/entry rounded-md ${dragged === i ? 'opacity-50' : ''}`}
          >
            <TextField
              label={s.editor.entry(label, i + 1)}
              value={entry}
              onChange={(next) => onChange(entries.map((e, at) => (at === i ? next : e)))}
              onEnter={addField}
              clearable={false}
              lang={lang}
              dir={dir}
              maxLength={maxLength}
              toolCount={entries.length > 1 ? 3 : 2}
              tools={
                <LineTools>
                  {entries.length > 1 && (
                    <button
                      type="button"
                      data-grip
                      draggable
                      onDragStart={() => setDragged(i)}
                      onDragEnd={() => setDragged(null)}
                      onKeyDown={(e) => {
                        const to =
                          e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : null;
                        if (to === null) return;
                        e.preventDefault();
                        if (to < 0 || to >= entries.length) return;
                        focusNext.current = `[data-entry="${to}"] [data-grip]`;
                        move(i, to);
                      }}
                      aria-label={s.editor.moveEntry(entry)}
                      title={s.editor.moveEntry(entry)}
                      className="inline-grid h-8 w-7 cursor-grab place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text"
                    >
                      <span aria-hidden="true">⠿</span>
                    </button>
                  )}
                  <ToolButton label={s.list.copyEntry(entry)} onClick={() => copy(entry)}>
                    <span aria-hidden="true">⧉</span>
                  </ToolButton>
                  <ToolButton
                    danger
                    label={s.editor.removeEntry(entry)}
                    onClick={() => {
                      focusNext.current =
                        i < entries.length - 1
                          ? `[data-entry="${i}"] textarea`
                          : '[data-add] textarea';
                      onChange(entries.filter((_, at) => at !== i));
                    }}
                  >
                    <span aria-hidden="true">×</span>
                  </ToolButton>
                </LineTools>
              }
            />
            {text && <p className="px-2.5 pb-1 text-xs text-muted">{text}</p>}
          </div>
        );
      })}
      {entries.length < max && (
        <div data-add>
          <TextField
            label={s.editor.addTo(label)}
            value={typed}
            onChange={onTyped}
            onEnter={add}
            lang={lang}
            dir={dir}
            placeholder={placeholder}
            maxLength={maxLength}
          />
        </div>
      )}
    </div>
  );
}
