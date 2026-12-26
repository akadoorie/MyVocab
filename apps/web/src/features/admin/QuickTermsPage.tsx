import type { CardFlag, QuickTerm, QuickTermList } from '@myvocab/contracts';
import { QUICK_TERM_NOTE_MAX } from '@myvocab/contracts';
import { TERM_LIMITS } from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { backState } from '../../components/BackLink';
import { CheckIcon, TrashIcon } from '../../components/Icons';
import { ApiError } from '../../lib/api';
import { adminStrings as s } from '../../strings-admin';
import { StickyRow } from '../removal/StickyRow';
import { SwipeAway } from '../removal/SwipeAway';
import { UndoBar } from '../removal/UndoBar';
import { useRemovals } from '../removal/use-removals';
import { useSwipeAway } from '../removal/use-swipe-away';
import { adminApi, CARD_FLAGS_QUERY, errorMessage } from './admin-api';
import { LineTools, TextField, ToolButton } from './term-editor/fields';
import { QUICK_TERMS_QUERY, QuickTermForm } from './QuickTermForm';
import { ErrorState, ghostButton, Loading, PageTitle, useCopyText } from './ui';

const t = s.quickTerms;
/** How long "✓ Saved" stays beside the count. */
const SAVED_MS = 2500;

function age(createdAt: number, now: number): string {
  const minutes = Math.floor((now - createdAt) / 60_000);
  if (minutes < 60) return t.age.minutes(minutes);
  if (minutes < 48 * 60) return t.age.hours(Math.floor(minutes / 60));
  return t.age.days(Math.floor(minutes / (24 * 60)));
}

/**
 * `/admin/quick-terms` (D-274): add a quick term, and the ones waiting, newest first. "Make a term"
 * opens New term with the language and text filled in (the spelling can be fixed there); creating
 * it removes the entry. One whose letters are a term already links to that term instead. ✕ or a
 * swipe left removes one, with Undo beside the count, as on Saved and Known (D-241), without the dust (D-275).
 * The term and the note are edited in place, as in the term editor, each with ⧉ and ✕; a change is
 * saved on leaving the field or on Enter, and Esc puts back the saved text (D-277).
 */
export function QuickTermsPage() {
  const list = useQuery({ queryKey: QUICK_TERMS_QUERY, queryFn: adminApi.quickTerms });
  const [now] = useState(() => Date.now());
  // Gone from the list at once; the server is told when Undo is over (or the page is left).
  const removals = useRemovals<QuickTerm>({
    keyOf: (q) => q.id,
    send: (rows, keepalive) =>
      Promise.all(
        rows.map((q) =>
          adminApi.deleteQuickTerm(q.id, keepalive).catch((e: unknown) => {
            if (!(e instanceof ApiError && e.status === 404)) throw e; // gone already
          }),
        ),
      ),
    queryKey: QUICK_TERMS_QUERY,
    failed: t.removeFailed,
  });
  const [swiped, setSwiped] = useState(false); // how the last one was removed
  const here = backState(t.title, '/admin/quick-terms');
  const items = list.data?.quickTerms.filter((q) => !removals.stateOf(q)) ?? [];
  const undoable = removals.latest;
  const removed = undoable?.rows[0];

  // "✓ Saved" beside the count, where Undo shows, for a moment after an edit (D-277).
  const [savedAt, setSavedAt] = useState<number | null>(null);
  useEffect(() => {
    if (savedAt === null) return;
    const timer = window.setTimeout(() => setSavedAt(null), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  const remove = (q: QuickTerm, bySwipe = false) => {
    setSwiped(bySwipe);
    removals.remove([q]);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>{t.title}</PageTitle>
      <div className="rounded-[14px] border border-border bg-surface p-4">
        <QuickTermForm focusFirst />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 && !removals.any ? (
        <p className="py-6 text-center text-muted">{t.empty}</p>
      ) : (
        <section aria-label={t.waiting(items.length)} className="flex flex-col">
          <StickyRow className="sticky-row--admin">
            <h2 className="shrink-0 text-sm font-semibold text-muted" aria-live="polite">
              {t.waiting(items.length)}
            </h2>
            <div className="ms-auto flex min-w-0 items-center gap-2">
              {savedAt !== null && (
                <span
                  key={savedAt}
                  role="status"
                  className="flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] border border-[rgba(139,108,255,0.35)] bg-surface-2 px-3 text-sm font-medium"
                >
                  <span aria-hidden="true" className="text-know">
                    ✓
                  </span>
                  {t.edited}
                </span>
              )}
              {undoable && removed && (
                <UndoBar
                  key={undoable.id}
                  text={removed.text}
                  status={t.removed}
                  label={t.undoLabel(removed.text)}
                  undoText={t.undo}
                  until={undoable.until}
                  from={undefined}
                  still
                  takeFocus={!swiped}
                  onUndo={() => removals.undo(undoable)}
                />
              )}
            </div>
          </StickyRow>
          {items.length === 0 ? (
            <p className="py-6 text-center text-muted">{t.empty}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((q) => (
                <QuickTermRow
                  key={q.id}
                  q={q}
                  now={now}
                  here={here}
                  onRemove={(bySwipe) => remove(q, bySwipe)}
                  onSaved={() => setSavedAt(Date.now())}
                />
              ))}
            </ul>
          )}
        </section>
      )}
      <ToFix now={now} here={here} />
    </div>
  );
}

/**
 * Cards to fix (D-281): flagged from a practice (✎ → Flag for later), newest first, each with its
 * direction and note. Fix opens the term editor on that card; ✓ marks it fixed, with Undo beside
 * the count, as for quick terms. Not shown while none is flagged.
 */
function ToFix({ now, here }: { now: number; here: ReturnType<typeof backState> }) {
  const f = s.cardFix;
  const flags = useQuery({ queryKey: CARD_FLAGS_QUERY, queryFn: adminApi.cardFlags });
  const removals = useRemovals<CardFlag>({
    keyOf: (c) => `${c.termId}:${c.langTarget}`,
    send: (rows, keepalive) =>
      Promise.all(
        rows.map((c) =>
          adminApi.deleteCardFlag(c.termId, c.langTarget, keepalive).catch((e: unknown) => {
            if (!(e instanceof ApiError && e.status === 404)) throw e; // gone already
          }),
        ),
      ),
    queryKey: CARD_FLAGS_QUERY,
    failed: f.removeFailed,
  });
  const items = flags.data?.cardFlags.filter((c) => !removals.stateOf(c)) ?? [];
  const undoable = removals.latest;
  const removed = undoable?.rows[0];
  if (items.length === 0 && !removals.any) return null;
  return (
    <section aria-label={f.toFix(items.length)} className="flex flex-col">
      <StickyRow className="sticky-row--admin">
        <h2 className="shrink-0 text-sm font-semibold text-muted" aria-live="polite">
          {f.toFix(items.length)}
        </h2>
        <div className="ms-auto flex min-w-0 items-center gap-2">
          {undoable && removed && (
            <UndoBar
              key={undoable.id}
              text={removed.text}
              status={f.fixed}
              label={f.undoLabel(removed.text)}
              undoText={t.undo}
              until={undoable.until}
              from={undefined}
              still
              takeFocus
              onUndo={() => removals.undo(undoable)}
            />
          )}
        </div>
      </StickyRow>
      <ul className="flex flex-col gap-2">
        {items.map((c) => (
          <li
            key={`${c.termId}:${c.langTarget}`}
            data-testid="card-flag"
            className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4"
          >
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="font-semibold break-words">
                <bdi lang={c.lang} dir={c.dir}>
                  {c.text}
                </bdi>
              </p>
              {c.note && (
                <p dir="auto" className="text-muted break-words">
                  {c.note}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="me-auto text-xs text-muted">
                {f.direction(c.lang, c.langTarget)} · {age(c.createdAt, now)}
              </span>
              <Link
                to={`/admin/terms/${c.termId}?view=${c.langTarget}`}
                state={here}
                aria-label={f.fixLabel(c.text)}
                className={`${ghostButton} flex items-center`}
              >
                {f.fix}
              </Link>
              <button
                type="button"
                aria-label={f.markFixedLabel(c.text)}
                title={f.markFixed}
                onClick={() => removals.remove([c])}
                className={`${ghostButton} grid min-w-11 place-items-center text-muted hover:text-know`}
              >
                <span aria-hidden="true" className="h-5 w-5">
                  <CheckIcon />
                </span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function QuickTermRow({
  q,
  now,
  here,
  onRemove,
  onSaved,
}: {
  q: QuickTerm;
  now: number;
  here: ReturnType<typeof backState>;
  onRemove: (bySwipe?: boolean) => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useSwipeAway(ref, () => onRemove(true));
  return (
    <li
      ref={ref}
      data-testid="swipe-row"
      data-row={q.id}
      className="removable swipe-row flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <InPlace
          q={q}
          onSaved={onSaved}
          field="text"
          label={t.termField(q.text)}
          copyLabel={t.copyTerm(q.text)}
          lang={q.lang}
          dir={q.dir}
          maxLength={TERM_LIMITS.textMax}
          textClass="font-semibold"
        />
        <InPlace
          q={q}
          onSaved={onSaved}
          field="note"
          label={t.noteField(q.text)}
          copyLabel={t.copyNote(q.text)}
          lang="en"
          dir={q.dir}
          auto
          placeholder={t.noteHint}
          maxLength={QUICK_TERM_NOTE_MAX}
          textClass="text-muted"
        />
        {q.existingTerm && (
          <p className="text-sm">
            {t.alreadyTerm}{' '}
            <Link
              to={`/admin/terms/${q.existingTerm.termId}`}
              state={here}
              className="text-accent underline"
            >
              <bdi lang={q.lang} dir={q.dir}>
                {q.existingTerm.text}
              </bdi>{' '}
              <span aria-hidden="true">↗</span>
            </Link>
          </p>
        )}
      </div>
      {/* Its language and age on the line of its buttons, so both fields have the full width. */}
      <div className="flex items-center gap-2">
        <span className="me-auto text-xs text-muted">
          {q.lang.toUpperCase()} · {age(q.createdAt, now)}
        </span>
        {!q.existingTerm && (
          <Link
            to={`/admin/terms/new?quick=${q.id}`}
            state={here}
            className={`${ghostButton} flex items-center`}
          >
            {t.makeTerm}
          </Link>
        )}
        <button
          type="button"
          aria-label={t.remove(q.text)}
          onClick={() => onRemove()}
          className={`${ghostButton} grid min-w-11 place-items-center text-muted hover:text-dontknow`}
        >
          <span aria-hidden="true" className="h-5 w-5">
            <TrashIcon />
          </span>
        </button>
      </div>
      <SwipeAway icon={<TrashIcon />} text={t.swipeRemove} />
    </li>
  );
}

/**
 * The term or the note of a quick term, edited in place (D-277): ⧉ copies it, ✕ empties it; leaving
 * the field or Enter saves a change, Esc puts back the saved text. A refused change stays in the
 * field, with the reason under it.
 */
function InPlace({
  q,
  field,
  label,
  copyLabel,
  lang,
  dir,
  auto = false,
  placeholder,
  maxLength,
  textClass,
  onSaved,
}: {
  q: QuickTerm;
  /** Says it was saved, beside the count. */
  onSaved: () => void;
  field: 'text' | 'note';
  label: string;
  copyLabel: string;
  lang: string;
  dir: 'ltr' | 'rtl';
  /** Its direction from its own text (a note may be in either language). */
  auto?: boolean;
  placeholder?: string;
  maxLength: number;
  textClass?: string;
}) {
  const queryClient = useQueryClient();
  const copy = useCopyText();
  const saved = q[field] ?? '';
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  // Saved elsewhere (another tab, the list reloaded): shown, unless there is an unsaved change.
  const [shown, setShown] = useState(saved);
  if (saved !== shown) {
    setShown(saved);
    if (draft === shown) setDraft(saved);
  }
  /** Esc was pressed: the blur that follows saves nothing. */
  const reverting = useRef(false);

  const save = () => {
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    if (draft.trim() === saved) {
      if (draft !== saved) setDraft(saved);
      setError(null);
      return;
    }
    adminApi.updateQuickTerm(q.id, { [field]: draft }).then(
      (updated) => {
        setError(null);
        setShown(updated[field] ?? '');
        setDraft(updated[field] ?? '');
        queryClient.setQueryData<QuickTermList>(
          QUICK_TERMS_QUERY,
          (old) => old && { quickTerms: old.quickTerms.map((x) => (x.id === q.id ? updated : x)) },
        );
        onSaved();
      },
      (e: unknown) => setError(errorMessage(e, s.common.genericError)),
    );
  };

  const text = draft.trim();
  const shownDir = auto ? (directionOf(text) ?? dir) : dir;
  return (
    <div className="group/entry min-w-0 flex-1">
      <TextField
        label={label}
        value={draft}
        onChange={setDraft}
        onBlur={save}
        onEscape={() => {
          reverting.current = true;
          setDraft(saved);
          setError(null);
          (document.activeElement as HTMLElement | null)?.blur();
        }}
        lang={auto ? '' : lang}
        dir={shownDir}
        placeholder={placeholder}
        maxLength={maxLength}
        textClass={textClass}
        toolCount={text ? 1 : 0}
        tools={
          text && (
            <LineTools>
              <ToolButton label={copyLabel} onClick={() => copy(draft)}>
                <span aria-hidden="true">⧉</span>
              </ToolButton>
            </LineTools>
          )
        }
      />
      {error && (
        <p role="alert" className="mt-1 text-sm text-dontknow">
          {error}
        </p>
      )}
    </div>
  );
}

/** As `dir="auto"`: by the first letter; none without letters. */
function directionOf(text: string): 'ltr' | 'rtl' | undefined {
  const letter = /\p{L}/u.exec(text)?.[0];
  if (!letter) return undefined;
  return /[\p{Script=Hebrew}\p{Script=Arabic}]/u.test(letter) ? 'rtl' : 'ltr';
}
