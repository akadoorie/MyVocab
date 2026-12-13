import type { AdminLanguage, AdminTopic } from '@myvocab/contracts';
import { TERM_LIMITS } from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { UNDO_MS } from '../../lib/undo';
import { useReportDraft } from './preview-drafts';
import { bareInput, ltrText } from './term-editor/fields';
import { ghostButton, inputClass, useCopyText } from './ui';
import { Clearable } from '../../components/ClearableField';

/** Shared pieces of the term editor and the quick-add page (PRD §7, FR-A11). */

export function useCatalog() {
  const languages = useQuery({ queryKey: ['admin', 'languages'], queryFn: adminApi.languages });
  const topics = useQuery({ queryKey: ['admin', 'topics'], queryFn: adminApi.topics });
  return {
    languages: languages.data?.languages ?? [],
    topics: topics.data?.topics ?? [],
    ready: languages.isSuccess && topics.isSuccess,
  };
}

/**
 * Whether a card is in a direction between two active languages that is off in Languages (D-259).
 * An inactive language has its own mark, which says more.
 */
export function useIsDirectionOff() {
  const { data } = useQuery({ queryKey: ['admin', 'languages'], queryFn: adminApi.languages });
  return (from: AdminLanguage, to: AdminLanguage) =>
    from.isActive &&
    to.isActive &&
    (data?.directions.some(
      (d) => d.langSource === from.code && d.langTarget === to.code && !d.isOn,
    ) ??
      false);
}

/** The term's own language first, then the others in their order (inactive ones marked). */
export function languagesFor(own: string, languages: readonly AdminLanguage[]): AdminLanguage[] {
  const first = languages.find((l) => l.code === own);
  return [...(first ? [first] : []), ...languages.filter((l) => l.code !== own)];
}

export type TermFieldsValue = {
  text: string;
  isCard: boolean;
  inSampleSet: boolean;
  topicIds: number[];
};

/** Text, Card Yes/No, Sample set and topics (the term box, PRD §7). */
export function TermFields({
  value,
  onChange,
  topics,
  errors,
  lang,
  dir,
  clearable = true,
}: {
  value: TermFieldsValue;
  onChange: (next: TermFieldsValue) => void;
  topics: AdminTopic[];
  errors: Record<string, string>;
  lang: string;
  dir: 'ltr' | 'rtl';
  /** With the ✕ that empties the field (D-268); not in the old term editor. */
  clearable?: boolean;
}) {
  const ids = { text: useId(), sample: useId(), card: useId() };
  const set = <K extends keyof TermFieldsValue>(key: K, v: TermFieldsValue[K]) =>
    onChange({ ...value, [key]: v });
  return (
    <>
      <div className="flex flex-col gap-1.5 md:col-span-2">
        <label htmlFor={ids.text} className="text-sm text-muted">
          {s.editor.text}
        </label>
        <Clearable label={s.editor.text} off={!clearable}>
          <input
            autoComplete="off"
            id={ids.text}
            lang={lang}
            dir={dir}
            value={value.text}
            maxLength={TERM_LIMITS.textMax}
            onChange={(e) => set('text', e.target.value)}
            className={inputClass}
            aria-invalid={errors.text ? true : undefined}
          />
        </Clearable>
        {errors.text && <p className="text-sm text-dontknow">{errors.text}</p>}
      </div>
      <fieldset className="flex flex-col gap-1.5" aria-describedby={`${ids.card}-help`}>
        <legend className="mb-1 text-sm text-muted">{s.editor.card}</legend>
        {/* Each option stays on one line; in a narrow column the second goes below. */}
        <div className="flex flex-wrap gap-x-4">
          {[true, false].map((on) => (
            <label key={String(on)} className="flex min-h-11 items-center gap-2 whitespace-nowrap">
              <input
                type="radio"
                name={ids.card}
                checked={value.isCard === on}
                onChange={() => set('isCard', on)}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              {on ? s.terms.cardYes : s.terms.cardNo}
            </label>
          ))}
        </div>
        <p id={`${ids.card}-help`} className="text-xs text-muted">
          {s.editor.cardHelp}
        </p>
      </fieldset>
      <label htmlFor={ids.sample} className="flex min-h-11 items-center gap-3">
        <input
          id={ids.sample}
          type="checkbox"
          checked={value.inSampleSet}
          onChange={(e) => set('inSampleSet', e.target.checked)}
          className="h-5 w-5 accent-[var(--accent)]"
          aria-describedby={`${ids.sample}-help`}
        />
        <span>
          {s.editor.inSampleSet}
          <span id={`${ids.sample}-help`} className="block text-xs text-muted">
            {s.editor.inSampleSetHelp}
          </span>
        </span>
      </label>
      <fieldset className="md:col-span-2">
        <legend className="mb-2 text-sm text-muted">{s.editor.topics}</legend>
        <div className="flex flex-wrap gap-2">
          {topics.map((c) => {
            const on = value.topicIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  set(
                    'topicIds',
                    on
                      ? value.topicIds.filter((id) => id !== c.id)
                      : [...value.topicIds, c.id].sort((a, b) => a - b),
                  )
                }
                className={`min-h-10 rounded-full border px-3 text-sm ${on ? 'border-accent bg-accent-strong text-[var(--on-color)]' : 'border-border text-muted hover:text-text'} ${c.isActive ? '' : 'opacity-60'}`}
              >
                {c.name}
              </button>
            );
          })}
        </div>
      </fieldset>
    </>
  );
}

/** Waits until the value stops changing for `ms`. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/**
 * The `[+ ]` box of a Translations or Synonyms row (PRD §7): suggests existing terms of that
 * language as you type (from the search words); Enter adds the highlighted suggestion or, when none
 * is highlighted, the typed text (a new term, created with Card: No).
 */
export function TermPicker({
  lang,
  dir,
  label,
  exclude,
  onAdd,
  disabled = false,
  typed,
  onTypedChange,
  previewKey,
  bare = false,
  clearable = true,
}: {
  lang: string;
  dir: 'ltr' | 'rtl';
  label: string;
  /** Texts already on the row (not suggested again). */
  exclude: readonly string[];
  onAdd: (text: string) => Promise<boolean>;
  disabled?: boolean;
  /** The text being typed, when the owner keeps it (a draft meaning saves it too, D-148). */
  typed?: string;
  onTypedChange?: (value: string) => void;
  /** In the term editor: the key the text being typed is shown under in the preview (D-152). */
  previewKey?: string;
  /** Without a box of its own: the chips around it have one (D-242). */
  bare?: boolean;
  /** With the ✕ that empties the field (D-268); not in the old term editor. */
  clearable?: boolean;
}) {
  const [own, setOwn] = useState('');
  const value = typed ?? own;
  const setValue = onTypedChange ?? setOwn;
  const pending = value.trim();
  useReportDraft(
    previewKey,
    pending && !disabled && !exclude.some((t) => t.toLowerCase() === pending.toLowerCase())
      ? pending
      : undefined,
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const q = useDebounced(value.trim(), 200);
  const suggest = useQuery({
    queryKey: ['admin', 'suggest', lang, q],
    queryFn: () => adminApi.terms({ lang, q, sort: 'text' }),
    enabled: q.length > 0,
    staleTime: 30_000,
  });
  const taken = new Set(exclude.map((t) => t.toLowerCase()));
  const options = (suggest.data?.terms ?? [])
    .filter((t) => !taken.has(t.text.toLowerCase()))
    .slice(0, 8);
  const shown = open && value.trim().length > 0 && options.length > 0;

  async function add(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    const ok = await onAdd(clean);
    setBusy(false);
    if (ok) {
      setValue('');
      setActive(-1);
      setOpen(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className={`relative flex-1 ${bare ? 'min-w-52' : 'min-w-[10rem]'}`}>
      <Clearable off={!clearable}>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
          aria-label={label}
          placeholder={bare ? ltrText(s.editor.addTermPlaceholder) : s.editor.addTermPlaceholder}
          autoComplete="off"
          lang={lang}
          dir={dir}
          value={value}
          disabled={disabled}
          // Not disabled: the field would lose the focus, and the next term is typed right away.
          readOnly={busy}
          maxLength={TERM_LIMITS.textMax}
          onChange={(e) => {
            setValue(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && options.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % options.length);
            } else if (e.key === 'ArrowUp' && options.length > 0) {
              e.preventDefault();
              setActive((i) => (i <= 0 ? options.length - 1 : i - 1));
            } else if (e.key === 'Escape') {
              setOpen(false);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              void add(shown && active >= 0 ? (options[active]?.text ?? value) : value);
            }
          }}
          className={bare ? bareInput : `${inputClass} min-h-10`}
        />
      </Clearable>
      {shown && (
        <ul
          id={listId}
          role="listbox"
          aria-label={s.editor.suggestions}
          className="absolute start-0 top-full z-20 mt-1 max-h-64 w-full overflow-auto rounded-[10px] border border-border bg-surface shadow-lg"
        >
          {options.map((t, i) => (
            <li
              key={t.termId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                void add(t.text);
              }}
              className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm ${i === active ? 'bg-surface-2' : ''}`}
            >
              <bdi lang={lang} dir={dir}>
                {t.text}
              </bdi>
              {!t.isCard && <span className="text-xs text-muted">{s.terms.cardNo}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One gloss (a meaning in one language): shown, then ✎ to edit it in place, or ✕ to delete it at
 * once, with Undo in its place for 7 seconds (D-158, D-174, as list entries); ⧉ copies it.
 */
export function GlossField({
  value,
  lang,
  dir,
  languageName,
  onSave,
  previewKey,
}: {
  value: string | null;
  lang: string;
  dir: 'ltr' | 'rtl';
  languageName: string;
  onSave: (next: string | null) => Promise<boolean>;
  /** In the term editor: the key its unsaved text is shown under in the preview (D-141). */
  previewKey?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const typed = draft.trim() ? draft.trim() : null;
  useReportDraft(previewKey, editing && typed !== value ? typed : undefined);
  const [busy, setBusy] = useState(false);
  const copy = useCopyText();
  // The gloss just deleted: its line shows "Deleted · Undo" in place, for UNDO_MS (D-174).
  const [removed, setRemoved] = useState<string | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (removed === null) return;
    undoButton.current?.focus();
    const timer = window.setTimeout(() => setRemoved(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [removed]);
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const remove = async (old: string) => {
    setBusy(true);
    const ok = await onSave(null);
    setBusy(false);
    if (ok) setRemoved(old);
  };
  const undo = async () => {
    if (removed === null) return;
    setBusy(true);
    const ok = await onSave(removed);
    setBusy(false);
    if (ok) setRemoved(null);
  };
  // Opening the editor puts the cursor in it (a deliberate press of ✎, not on page load).
  useEffect(() => {
    if (editing) area.current?.focus();
  }, [editing]);
  if (!editing && removed !== null) {
    return (
      <div
        data-testid="gloss-removed"
        className="flex min-h-10 items-center gap-2 rounded-[10px] border border-dashed border-border px-3 text-sm text-muted"
      >
        <span role="status" className="min-w-0 flex-1 truncate">
          {s.editor.glossDeleted(languageName)}
        </span>
        <button
          ref={undoButton}
          type="button"
          disabled={busy}
          onClick={() => void undo()}
          className="min-h-10 shrink-0 rounded-[8px] px-3 font-semibold text-accent hover:bg-surface hover:text-text"
        >
          {s.list.undo}
        </button>
      </div>
    );
  }
  if (!editing) {
    return (
      <div className="flex min-h-10 items-start gap-2">
        <p lang={lang} dir={dir} className={`min-w-0 flex-1 py-2 ${value ? '' : 'text-muted'}`}>
          {value ?? '—'}
        </p>
        <button
          type="button"
          className={ghostButton}
          aria-label={value ? s.editor.editGloss(languageName) : s.editor.addGloss(languageName)}
          title={value ? s.editor.editGloss(languageName) : s.editor.addGloss(languageName)}
          onClick={() => {
            setDraft(value ?? '');
            setEditing(true);
          }}
        >
          <span aria-hidden="true">{value ? '✎' : '+'}</span>
        </button>
        {value && (
          <button
            type="button"
            className={ghostButton}
            aria-label={s.editor.copyGloss(languageName)}
            title={s.editor.copyGloss(languageName)}
            onClick={() => copy(value)}
          >
            <span aria-hidden="true">⧉</span>
          </button>
        )}
        {value && (
          <button
            type="button"
            className={`${ghostButton} hover:text-dontknow`}
            disabled={busy}
            aria-label={s.editor.deleteGloss(languageName)}
            title={s.editor.deleteGloss(languageName)}
            onClick={() => void remove(value)}
          >
            <span aria-hidden="true">✕</span>
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="sr-only">
        {s.editor.editGloss(languageName)}
      </label>
      <textarea
        id={id}
        lang={lang}
        dir={dir}
        ref={area}
        rows={2}
        value={draft}
        maxLength={TERM_LIMITS.glossMax}
        placeholder={s.editor.glossPlaceholder}
        onChange={(e) => setDraft(e.target.value)}
        className={`${inputClass} py-2`}
      />
      <div className="flex gap-2">
        <button
          type="button"
          className={ghostButton}
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onSave(draft.trim() ? draft.trim() : null).then((ok) => {
              setBusy(false);
              if (ok) setEditing(false);
            });
          }}
        >
          {busy ? s.common.saving : s.common.save}
        </button>
        <button type="button" className={ghostButton} onClick={() => setEditing(false)}>
          {s.common.cancel}
        </button>
      </div>
    </div>
  );
}

export type GuardMeaning = {
  meaningId: string;
  glosses: Record<string, string>;
  terms: { lang: string; text: string }[];
};

/** One line describing a meaning: its glosses and terms (for the guard). */
export function meaningSummary(m: GuardMeaning): string {
  const gloss = Object.values(m.glosses)[0];
  const terms = m.terms.map((t) => t.text).join(', ');
  return [gloss, terms].filter(Boolean).join(' · ') || '—';
}

/**
 * "Is it one of these?" (PRD §7): typing a term that already has meanings into a new meaning offers
 * to join one of its meanings instead of making a second copy.
 */
export function MeaningGuard({
  text,
  meanings,
  onJoin,
  onNew,
  onCancel,
}: {
  text: string;
  meanings: GuardMeaning[];
  onJoin: (meaningId: string) => void;
  onNew: () => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState(meanings[0]?.meaningId ?? '');
  const name = useId();
  return (
    <ConfirmDialog
      title={s.editor.guardTitle(text)}
      body={s.editor.guardBody}
      confirmLabel={s.editor.guardJoin}
      cancelLabel={s.common.cancel}
      onConfirm={() => onJoin(chosen)}
      onCancel={onCancel}
    >
      <fieldset className="flex flex-col gap-2">
        {meanings.map((m, i) => (
          <label key={m.meaningId} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name={name}
              checked={chosen === m.meaningId}
              onChange={() => setChosen(m.meaningId)}
              className="mt-1 h-4 w-4 accent-[var(--accent)]"
            />
            <span>
              {i + 1}. {meaningSummary(m)}
            </span>
          </label>
        ))}
      </fieldset>
      <button type="button" className={`${ghostButton} mt-3`} onClick={onNew}>
        {s.editor.guardNew}
      </button>
    </ConfirmDialog>
  );
}
