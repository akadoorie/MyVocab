import { CARD_FLAG_NOTE_MAX, type AdminTerm, type CardFlagList } from '@myvocab/contracts';
import type { ReadyCard, TextDir } from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { adminStrings as s } from '../../strings-admin';
import { adminApi, CARD_FLAGS_QUERY, errorMessage } from './admin-api';
import { TermPage } from './editor-shared';
import { Editor } from './term-editor/TermEditorPage';
import { ghostButton, inputClass } from './ui';

const f = s.cardFix;

/** The card the admin is on in the practice. */
export type FixedCard = {
  termId: string;
  text: string;
  langSource: string;
  langTarget: string;
  sourceDir: TextDir;
};

const FORM_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * "Fix this card" (D-281), over a practice, opened by the admins' ✎ on the card. Its own lazy
 * chunk: learners never download it. The term editor shows only this card's fields; Save fixes the
 * term (its ready cards are rebuilt at once), and the practice shows the card as it is now.
 * "Flag for later" keeps the card, with a note, in the "To fix" list on Quick terms. ✕, Escape, a
 * tap outside or the phone's Back closes it, asking first when something isn't saved. English and
 * left to right, as the admin area.
 */
export function CardFixSheet({
  card,
  backPressed,
  onBackSeen,
  onFixed,
  onClose,
  onOpenEditor,
}: {
  card: FixedCard;
  /** The phone's (or the browser's) Back was pressed: the practice caught it, and it closes this. */
  backPressed: boolean;
  /** Lets go of the caught Back: the practice stays where it is. */
  onBackSeen: () => void;
  /** After a Save: the card as it is now, or null when it is no longer playable. */
  onFixed: (fresh: ReadyCard | null) => void;
  onClose: () => void;
  /** A term's editor, in place of the practice, which keeps its place (asked first when unsaved). */
  onOpenEditor: (path: string) => void;
}) {
  const titleId = useId();
  const toast = useToast();
  const panel = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'fix' | 'flag'>('fix');
  const [unsaved, setUnsaved] = useState(0);
  const [askClose, setAskClose] = useState(false);
  // Where to go once "Close without saving?" is answered: a term's editor, or back to the practice.
  const [goTo, setGoTo] = useState<string | null>(null);
  const flags = useQuery({ queryKey: CARD_FLAGS_QUERY, queryFn: adminApi.cardFlags });
  const flag = flags.data?.cardFlags.find(
    (x) => x.termId === card.termId && x.langTarget === card.langTarget,
  );

  const tryClose = useCallback(() => {
    setGoTo(null);
    if (unsaved > 0) setAskClose(true);
    else onClose();
  }, [unsaved, onClose]);
  const openEditor = useCallback(
    (path: string) => {
      setGoTo(path);
      if (unsaved > 0) setAskClose(true);
      else onOpenEditor(path);
    },
    [unsaved, onOpenEditor],
  );

  // The phone's Back, caught by the practice (the router's event, answered right after it).
  useEffect(() => {
    if (!backPressed) return;
    const timer = window.setTimeout(() => {
      onBackSeen();
      tryClose();
    });
    return () => window.clearTimeout(timer);
  }, [backPressed, onBackSeen, tryClose]);

  // Escape closes, but not from a field (it puts the field back there) or under a question (it
  // answers that).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || askClose) return;
      const target = e.target as HTMLElement | null;
      if (target && FORM_TAGS.has(target.tagName)) return;
      if (document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length > 1) return;
      tryClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [tryClose, askClose]);

  // The sheet takes the focus, not a field: no keyboard pops up over the card on a phone.
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  const onUnsaved = useCallback((n: number) => setUnsaved(n), []);
  const onSaved = useCallback(
    (_term: AdminTerm) => {
      void adminApi.termCard(card.termId, card.langTarget).then(
        ({ card: fresh }) => {
          onFixed(fresh);
          toast.show({ message: fresh ? f.saved : f.notPlayable });
          onClose();
        },
        (e: unknown) => toast.show({ message: errorMessage(e, s.common.genericError) }),
      );
    },
    [card.termId, card.langTarget, onFixed, onClose, toast],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4">
      {/* A tap outside closes it (asking first when something isn't saved). */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={tryClose}
        className="absolute inset-0 cursor-default bg-black/60"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        lang="en"
        dir="ltr"
        data-testid="card-fix"
        className="page-bg relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-y-auto overscroll-contain rounded-t-[16px] border border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[var(--card-shadow)] outline-none md:rounded-[16px] md:px-6"
      >
        <div className="flex items-center gap-3 pb-1">
          <h2 id={titleId} className="min-w-0 text-lg font-semibold">
            {f.title}
            <span className="ms-2 text-sm font-normal text-muted">
              {f.direction(card.langSource, card.langTarget)}
            </span>
          </h2>
          {/* In the same window; the editor leads back to the practice, which keeps its place. */}
          <a
            href={`/admin/terms/${card.termId}?view=${card.langTarget}`}
            onClick={(e) => {
              e.preventDefault();
              openEditor(`/admin/terms/${card.termId}?view=${card.langTarget}`);
            }}
            className="ms-auto shrink-0 text-sm text-accent"
          >
            {f.fullEditor}
          </a>
          <button
            type="button"
            aria-label={f.close}
            onClick={tryClose}
            className="-me-2 flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-full text-muted hover:text-text"
          >
            ✕
          </button>
        </div>

        {flag && mode === 'fix' && (
          <FlagBox note={flag.note} onEdit={() => setMode('flag')} card={card} />
        )}

        {/* Kept while flagging, so "Fix it now" finds the changes made before. */}
        <div className={mode === 'fix' ? 'contents' : 'hidden'}>
          <TermPage id={card.termId}>
            {(term, languages, topics) => (
              <Editor
                key={term.termId}
                term={term}
                languages={languages}
                topics={topics}
                card={{ langTarget: card.langTarget, onSaved, onUnsaved, openTerm: openEditor }}
              />
            )}
          </TermPage>
          <div className="mt-4 flex justify-center border-t border-border pt-3">
            <button type="button" className={ghostButton} onClick={() => setMode('flag')}>
              {f.flagLater}
            </button>
          </div>
        </div>
        {mode === 'flag' && (
          <FlagForm
            card={card}
            note={flag?.note ?? ''}
            flagged={!!flag}
            unsaved={unsaved}
            onBack={() => setMode('fix')}
            onDone={onClose}
          />
        )}
      </div>
      {askClose && (
        <ConfirmDialog
          title={f.closeTitle}
          body={f.closeBody}
          confirmLabel={f.closeAnyway}
          cancelLabel={f.keepEditing}
          danger
          onCancel={() => setAskClose(false)}
          onConfirm={() => {
            setAskClose(false);
            if (goTo) onOpenEditor(goTo);
            else onClose();
          }}
        />
      )}
    </div>
  );
}

/** The card is flagged already: its note, to change, and "Fixed". */
function FlagBox({
  note,
  card,
  onEdit,
}: {
  note: string | null;
  card: FixedCard;
  onEdit: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return (
    <div
      data-testid="flag-note"
      className="my-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[10px] border border-hint px-3 py-1.5"
    >
      <button type="button" onClick={onEdit} className="min-h-9 min-w-0 text-start text-sm">
        <span className="font-semibold text-hint">{f.flaggedNote}</span>{' '}
        {note ? <span dir="auto">{note}</span> : <span className="text-muted">{f.noNote}</span>}
      </button>
      <button
        type="button"
        className={ghostButton}
        onClick={() =>
          void adminApi
            .deleteCardFlag(card.termId, card.langTarget)
            .then(() => queryClient.invalidateQueries({ queryKey: CARD_FLAGS_QUERY }))
            .catch((e: unknown) => toast.show({ message: errorMessage(e, s.common.genericError) }))
        }
      >
        <span aria-hidden="true">✓ </span>
        {f.markFixed}
      </button>
    </div>
  );
}

/** "Flag for later": a note, then Flag (or Enter). A flagged card can be marked fixed here too. */
function FlagForm({
  card,
  note: savedNote,
  flagged,
  unsaved,
  onBack,
  onDone,
}: {
  card: FixedCard;
  note: string;
  flagged: boolean;
  /** Changes made before switching here, kept for "Fix it now". */
  unsaved: number;
  onBack: () => void;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const noteId = useId();
  const [note, setNote] = useState(savedNote);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flag = () => {
    if (busy) return;
    setBusy(true);
    adminApi
      .saveCardFlag(card.termId, card.langTarget, { note })
      .then(async () => {
        const list = await queryClient.fetchQuery({
          queryKey: CARD_FLAGS_QUERY,
          queryFn: adminApi.cardFlags,
          staleTime: 0,
        });
        toast.show({ message: f.flagged((list as CardFlagList).cardFlags.length) });
        onDone();
      })
      .catch((e: unknown) => {
        setError(errorMessage(e, s.common.genericError));
        setBusy(false);
      });
  };
  const unflag = () => {
    setBusy(true);
    adminApi
      .deleteCardFlag(card.termId, card.langTarget)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: CARD_FLAGS_QUERY });
        onDone();
      })
      .catch((e: unknown) => {
        setError(errorMessage(e, s.common.genericError));
        setBusy(false);
      });
  };

  return (
    <form
      className="flex flex-col gap-3 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        flag();
      }}
    >
      <p className="font-semibold break-words">
        <bdi lang={card.langSource} dir={card.sourceDir}>
          {card.text}
        </bdi>
      </p>
      <label htmlFor={noteId} className="text-sm text-muted">
        {f.note}
      </label>
      <input
        id={noteId}
        type="text"
        dir="auto"
        autoComplete="off"
        // Opened on purpose: the keyboard may come up at once.
        // eslint-disable-next-line jsx-a11y-x/no-autofocus
        autoFocus
        value={note}
        maxLength={CARD_FLAG_NOTE_MAX}
        placeholder={f.notePlaceholder}
        onChange={(e) => {
          setNote(e.target.value);
          setError(null);
        }}
        className={`${inputClass} text-base`}
      />
      {error && (
        <p role="alert" className="text-sm text-dontknow">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={ghostButton} onClick={onBack}>
          ← {f.fixNow}
          {unsaved > 0 ? ` (${s.editor.unsavedChanges(unsaved)})` : ''}
        </button>
        {flagged && (
          <button type="button" className={ghostButton} disabled={busy} onClick={unflag}>
            <span aria-hidden="true">✓ </span>
            {f.markFixed}
          </button>
        )}
        <button
          type="submit"
          disabled={busy}
          className="ms-auto min-h-10 rounded-md bg-accent-strong px-5 font-semibold text-[var(--on-color)] disabled:opacity-40"
        >
          {busy ? f.flagging : f.flag}
        </button>
      </div>
    </form>
  );
}

/** The card as it is now (after the full editor), or null when it is no longer playable. */
export async function freshCard(termId: string, langTarget: string): Promise<ReadyCard | null> {
  return (await adminApi.termCard(termId, langTarget)).card;
}
