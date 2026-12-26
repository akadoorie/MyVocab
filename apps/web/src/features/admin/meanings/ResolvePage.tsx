import type { AdminLanguage, MeaningGroup } from '@myvocab/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { BackLink, backState, useBackFrom } from '../../../components/BackLink';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { useToast } from '../../../components/Toast';
import { ApiError } from '../../../lib/api';
import { useMediaQuery } from '../../../lib/useMediaQuery';
import { adminStrings as s } from '../../../strings-admin';
import { adminApi, errorMessage } from '../admin-api';
import { useLeaveGuard, useUnloadGuard } from '../editor-shared';
import { useCatalog, useIsDirectionOff } from '../term-parts';
import { ErrorState, Loading } from '../ui';
import { ActionSheet, SheetButton } from './ActionSheet';
import { languagesShown, MeaningColumn, meaningName } from './MeaningColumn';
import {
  addTerm,
  alsoAdd,
  cardChanges,
  changesOf,
  deleteEntry,
  draftOf,
  glossConflicts,
  linkOf,
  live,
  meaningOf,
  merge,
  moveEntry,
  moveTerm,
  setGloss,
  takeOff,
  targetsFor,
  unmerge,
  type ListName,
  type ResolveDraft,
} from './resolve-draft';
import { notesOf, type ResolveNote } from './resolve-notes';
import { ResolveReview } from './ResolveReview';

const s2 = s.meanings;
const around = (termId: string) => ['admin', 'meanings-around', termId] as const;

/**
 * The Resolve page (D-288): the meanings around a term side by side, to move terms between them,
 * merge two, and fix their glosses, all saved together. Opened from a term editor's meaning
 * ("Resolve…") or from Meanings.
 */
export function ResolvePage() {
  const { termId = '' } = useParams();
  const query = useQuery({
    queryKey: around(termId),
    queryFn: () => adminApi.meaningsAround(termId),
    // The draft is made from it: it is read again only when asked to.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const catalog = useCatalog();
  // A new version (saved or loaded again) starts a new draft.
  const [round, setRound] = useState(0);
  if (query.isPending || !catalog.ready) return <Loading />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Resolve
      key={`${termId}-${round}`}
      group={query.data}
      languages={catalog.languages}
      onReload={async () => {
        await query.refetch();
        setRound((r) => r + 1);
      }}
      onSaved={() => setRound((r) => r + 1)}
    />
  );
}

type Sheet =
  | { kind: 'term'; termId: string; key: string; open: 'move' | 'also' | null }
  | { kind: 'entry'; termId: string; list: ListName; index: number; key: string };
type MergeAsk = { from: string; into: string; langs: string[]; take: Record<string, boolean> };
type Problem = { message: string; stale: boolean };

function Resolve({
  group,
  languages,
  onReload,
  onSaved,
}: {
  group: MeaningGroup;
  languages: AdminLanguage[];
  onReload: () => Promise<void>;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ResolveDraft>(() => draftOf(group));
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mergeAsk, setMergeAsk] = useState<MergeAsk | null>(null);
  const [review, setReview] = useState(false);
  const [confirmUnplayable, setConfirmUnplayable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const wide = useMediaQuery('(min-width: 768px)', true);
  const back = useBackFrom();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isOff = useIsDirectionOff();
  const skip = useRef(false);
  // Opened from the Meanings list for one meaning (D-289): it is outlined and scrolled into view.
  const [params] = useSearchParams();
  const focusKey = params.get('meaning');
  useEffect(() => {
    if (focusKey)
      document.getElementById(`meaning-${focusKey}`)?.scrollIntoView?.({ block: 'center' });
  }, [focusKey]);

  const changes = useMemo(() => changesOf(draft, group), [draft, group]);
  const notes = useMemo(() => notesOf(draft, group.checks), [draft, group.checks]);
  const cards = useMemo(() => {
    const byCode = new Map(languages.map((l) => [l.code, l]));
    const on = (from: string) => {
      const a = byCode.get(from);
      return languages
        .filter((b) => a?.isActive && b.isActive && b.code !== from && !isOff(a, b))
        .map((b) => b.code);
    };
    return cardChanges(draft, group, on);
  }, [draft, group, languages, isOff]);
  const shownLanguages = useMemo(() => languagesShown(draft, languages), [draft, languages]);
  const unsaved = changes.count;
  useUnloadGuard(unsaved > 0);

  const edit = (change: (d: ResolveDraft) => ResolveDraft) => {
    setDraft(change);
    setProblem((p) => (p?.stale ? p : null));
  };
  const letter = (key: string) => meaningOf(draft, key).letter;
  const textOf = (termId: string) => draft.terms[termId]?.text ?? '';
  const flagged = new Set(notes.flatMap((n) => ('key' in n ? [n.key] : [n.a, n.b])));

  async function save() {
    if (unsaved === 0 || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const fresh = await adminApi.saveMeaningsAround(group.start.termId, changes.body);
      queryClient.setQueryData(around(group.start.termId), fresh);
      // Each term's own page shows its meanings: read them again there.
      void queryClient.invalidateQueries({ queryKey: ['admin', 'term'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
      toast.show({ message: s2.saved });
      skip.current = true;
      onSaved();
    } catch (e) {
      setProblem(
        e instanceof ApiError && e.status === 409
          ? { message: s2.stale, stale: true }
          : { message: errorMessage(e, s.common.genericError), stale: false },
      );
    } finally {
      setSaving(false);
    }
  }
  /** Save, after the review on a phone, and a question when a card stops being playable. */
  function askSave() {
    if (unsaved === 0 || saving) return;
    if (!wide && !review) return setReview(true);
    if (cards.some((c) => c.before && !c.after) && !confirmUnplayable)
      return setConfirmUnplayable(true);
    setReview(false);
    setConfirmUnplayable(false);
    void save();
  }

  // Ctrl+S (⌘S) saves from any field, as in the term editor.
  const saveNow = useRef(askSave);
  useEffect(() => {
    saveNow.current = askSave;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's')
        return;
      e.preventDefault();
      saveNow.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function startMerge(from: string, into: string) {
    const langs = glossConflicts(draft, from, into);
    if (langs.length === 0) return edit((d) => merge(d, from, into, []));
    setMergeAsk({ from, into, langs, take: {} });
  }

  const start = group.start;
  const editorPath = (termId: string) => `/admin/terms/${termId}`;
  const here = `/admin/meanings/around/${start.termId}`;
  const title = s2.title(start.text);
  const shown = draft.meanings.length;

  return (
    <div className="flex flex-col gap-4 pb-24">
      <div className="flex flex-col gap-1">
        {back && <BackLink text={s.nav.backTo(back.label)} className="mb-1 text-sm" />}
        <h1 className="text-xl font-semibold">{title}</h1>
        {group.total > group.meanings.length && (
          <p className="text-sm text-muted">{s2.more(group.total, group.meanings.length)}</p>
        )}
      </div>

      {notes.length > 0 && (
        <ul data-testid="resolve-notes" className="flex flex-col gap-1.5 text-sm">
          {notes.map((n, i) => (
            <Note
              key={i}
              note={n}
              letter={letter}
              textOf={textOf}
              langName={(code) => languages.find((l) => l.code === code)?.name ?? code}
              onMerge={startMerge}
            />
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div
          className="grid min-w-0 flex-1 gap-3"
          style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, 21rem), 1fr))` }}
        >
          {draft.meanings.map((m) => (
            <MeaningColumn
              key={m.key}
              draft={draft}
              meaning={m}
              languages={shownLanguages}
              flagged={flagged.has(m.key)}
              focused={m.key === focusKey}
              onTerm={(termId) => setSheet({ kind: 'term', termId, key: m.key, open: null })}
              onEntry={(termId, list, index) =>
                setSheet({ kind: 'entry', termId, list, index, key: m.key })
              }
              onGloss={(lang, text) => edit((d) => setGloss(d, m.key, lang, text))}
              onAddTerm={async (lang, text) => {
                const found = (await adminApi.lookup(lang, text).catch(() => null))?.term;
                if (!found) {
                  toast.show({ message: s2.noSuchTerm(text) });
                  return false;
                }
                edit((d) =>
                  addTerm(d, m.key, {
                    termId: found.termId,
                    lang: found.lang,
                    text: found.text,
                    isCard: false,
                    data: null,
                  }),
                );
                return true;
              }}
              onMerge={(into) => startMerge(m.key, into)}
              onUnmerge={() => edit((d) => unmerge(d, m.key))}
            />
          ))}
        </div>
        {wide && unsaved > 0 && (
          <aside className="rounded-[10px] bg-surface p-3.5 lg:sticky lg:top-4 lg:w-80 lg:shrink-0">
            <ResolveReview lines={changes.lines} cards={cards} />
          </aside>
        )}
      </div>
      {shown === 0 && <p className="text-muted">{s.common.loadFailed}</p>}

      <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-bg px-4 py-2.5 md:mx-0 md:px-0">
        {problem && (
          <div
            role="alert"
            className="mb-2 flex flex-wrap items-center gap-2 text-sm text-dontknow"
          >
            <span>{problem.message}</span>
            {problem.stale && (
              <button
                type="button"
                onClick={() => {
                  skip.current = true;
                  void onReload();
                }}
                className="text-accent underline"
              >
                {s2.loadSaved}
              </button>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <span role="status" className="me-auto text-sm text-hint" data-testid="unsaved-count">
            {unsaved > 0 ? s.editor.unsavedChanges(unsaved) : ''}
          </span>
          <button
            type="button"
            disabled={unsaved === 0 || saving}
            onClick={() => {
              setDraft(draftOf(group));
              setProblem(null);
            }}
            className="min-h-11 rounded-md border border-border px-3.5 enabled:hover:border-accent disabled:opacity-40 md:min-h-9"
          >
            {s.common.discard}
          </button>
          <button
            type="button"
            disabled={unsaved === 0 || saving || problem?.stale === true}
            onClick={askSave}
            title={s.editor.saveKeys}
            aria-keyshortcuts="Control+S"
            className="min-h-11 rounded-md bg-accent-strong px-4 font-semibold text-[var(--on-color)] disabled:opacity-40 md:min-h-9"
          >
            {saving ? s.common.saving : wide ? s.common.save : s2.review}
          </button>
        </div>
      </div>

      {sheet?.kind === 'term' && (
        <TermSheet
          draft={draft}
          sheet={sheet}
          editorLink={{
            to: editorPath(sheet.termId),
            state: backState(title, here),
          }}
          onOpen={(open) => setSheet({ ...sheet, open: sheet.open === open ? null : open })}
          onClose={() => setSheet(null)}
          onMove={(to) => {
            edit((d) => moveTerm(d, sheet.termId, sheet.key, to));
            setSheet(null);
          }}
          onAlsoAdd={(to) => {
            edit((d) => alsoAdd(d, sheet.termId, to));
            setSheet(null);
          }}
          onTakeOff={() => {
            edit((d) => takeOff(d, sheet.termId, sheet.key));
            setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'entry' && (
        <EntrySheet
          draft={draft}
          sheet={sheet}
          onClose={() => setSheet(null)}
          onMove={(to) => {
            edit((d) => moveEntry(d, sheet.termId, sheet.list, sheet.index, sheet.key, to));
            setSheet(null);
          }}
          onDelete={() => {
            edit((d) => deleteEntry(d, sheet.termId, sheet.list, sheet.index, sheet.key));
            setSheet(null);
          }}
        />
      )}
      {mergeAsk && (
        <ConfirmDialog
          title={s2.mergeTitle(letter(mergeAsk.from), letter(mergeAsk.into))}
          body={s2.mergeBody(letter(mergeAsk.into))}
          confirmLabel={s2.merge}
          cancelLabel={s.common.cancel}
          defaultAnswer="confirm"
          onCancel={() => setMergeAsk(null)}
          onConfirm={() => {
            const take = mergeAsk.langs.filter((code) => mergeAsk.take[code]);
            edit((d) => merge(d, mergeAsk.from, mergeAsk.into, take));
            setMergeAsk(null);
          }}
        >
          <GlossChoice
            ask={mergeAsk}
            draft={draft}
            languages={languages}
            onChange={(code, fromOne) =>
              setMergeAsk({ ...mergeAsk, take: { ...mergeAsk.take, [code]: fromOne } })
            }
          />
        </ConfirmDialog>
      )}
      {review && !wide && (
        <ActionSheet title={s2.confirmTitle} onClose={() => setReview(false)}>
          <div className="px-4.5 py-3">
            <ResolveReview lines={changes.lines} cards={cards} />
          </div>
          <div className="px-4.5">
            <button
              type="button"
              onClick={askSave}
              className="min-h-11 w-full rounded-md bg-accent-strong font-semibold text-[var(--on-color)]"
            >
              {s.common.save}
            </button>
          </div>
        </ActionSheet>
      )}
      {confirmUnplayable && (
        <ConfirmDialog
          title={s2.confirmTitle}
          body={s2.confirmUnplayable}
          confirmLabel={s.common.save}
          cancelLabel={s.common.cancel}
          danger
          onCancel={() => setConfirmUnplayable(false)}
          onConfirm={askSave}
        />
      )}
      <LeaveGuard active={unsaved > 0} skip={skip} />
    </div>
  );
}

function Note({
  note,
  letter,
  textOf,
  langName,
  onMerge,
}: {
  note: ResolveNote;
  letter: (key: string) => string;
  textOf: (termId: string) => string;
  langName: (code: string) => string;
  onMerge: (from: string, into: string) => void;
}) {
  const target = 'key' in note ? note.key : note.a;
  const words = (list: string[]) => list.map((w) => `“⁨${w}⁩”`).join(', ');
  const text =
    note.kind === 'similar'
      ? s2.notes.similar(letter(note.a), letter(note.b), note.lang, words(note.words))
      : note.kind === 'hint'
        ? s2.notes.hint(textOf(note.termId), letter(note.key))
        : note.kind === 'oneLanguage'
          ? s2.notes.oneLanguage(letter(note.key))
          : note.kind === 'crowded'
            ? s2.notes.crowded(letter(note.key), note.count, langName(note.lang))
            : s2.notes.samePair(
                letter(note.a),
                letter(note.b),
                textOf(note.termIds[0]),
                textOf(note.termIds[1]),
              );
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-hint/45 px-3 py-2">
      <span className="min-w-0 flex-1">{text}</span>
      {note.kind === 'similar' ? (
        <button
          type="button"
          onClick={() => onMerge(note.b, note.a)}
          className="text-accent hover:underline"
        >
          {s2.notes.mergeAction(letter(note.a), letter(note.b))}
        </button>
      ) : (
        <a
          href={`#meaning-${target}`}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById(`meaning-${target}`)?.scrollIntoView({ block: 'start' });
          }}
          className="text-accent hover:underline"
        >
          {s2.notes.show}
        </a>
      )}
    </li>
  );
}

/** A term's actions: move it, add it to another meaning too, open it, or take it off. */
function TermSheet({
  draft,
  sheet,
  editorLink,
  onOpen,
  onClose,
  onMove,
  onAlsoAdd,
  onTakeOff,
}: {
  draft: ResolveDraft;
  sheet: Extract<Sheet, { kind: 'term' }>;
  editorLink: { to: string; state: unknown };
  onOpen: (open: 'move' | 'also') => void;
  onClose: () => void;
  onMove: (to: string | null) => void;
  onAlsoAdd: (to: string | null) => void;
  onTakeOff: () => void;
}) {
  const m = meaningOf(draft, sheet.key);
  const link = linkOf(m, sheet.termId)!;
  const lists = link.hints.length + link.otherSynonyms.length;
  const targets = targetsFor(draft, sheet.termId, sheet.key);
  const choices = (pick: (to: string | null) => void) => (
    <>
      {targets.map((x) => (
        <SheetButton key={x.key} indent onClick={() => pick(x.key)}>
          <span className="grid h-5.5 w-5.5 place-items-center rounded-full bg-surface-2 text-xs font-semibold">
            {x.letter}
          </span>
          <span className="truncate">{meaningName(draft, x) || s2.meaning(x.letter)}</span>
        </SheetButton>
      ))}
      <SheetButton indent onClick={() => pick(null)}>
        <span aria-hidden="true">+</span> {s2.newMeaning}
      </SheetButton>
    </>
  );
  return (
    <ActionSheet
      title={s2.termMenu(draft.terms[sheet.termId]?.text ?? '', m.letter)}
      subtitle={lists > 0 ? s2.listsMove(lists) : undefined}
      onClose={onClose}
    >
      <SheetButton expanded={sheet.open === 'move'} onClick={() => onOpen('move')}>
        <span aria-hidden="true">⇄</span> {s2.moveTo}
      </SheetButton>
      {sheet.open === 'move' && choices(onMove)}
      <SheetButton expanded={sheet.open === 'also'} onClick={() => onOpen('also')}>
        <span aria-hidden="true">+</span> {s2.alsoAdd}
      </SheetButton>
      {sheet.open === 'also' && choices(onAlsoAdd)}
      <Link
        to={editorLink.to}
        state={editorLink.state}
        className="flex min-h-12 w-full items-center gap-3 border-b border-border/50 px-4.5 hover:bg-surface-2"
      >
        <span aria-hidden="true">✎</span> {s2.openInEditor}
      </Link>
      <SheetButton danger onClick={onTakeOff}>
        <span aria-hidden="true">✕</span> {s2.takeOff}
        {lists > 0 && <span className="ms-auto text-xs">{s2.deletes(lists)}</span>}
      </SheetButton>
    </ActionSheet>
  );
}

/** A hint's or another synonym's actions: move it to the same term on another meaning, or delete it. */
function EntrySheet({
  draft,
  sheet,
  onClose,
  onMove,
  onDelete,
}: {
  draft: ResolveDraft;
  sheet: Extract<Sheet, { kind: 'entry' }>;
  onClose: () => void;
  onMove: (to: string) => void;
  onDelete: () => void;
}) {
  const entry = linkOf(meaningOf(draft, sheet.key), sheet.termId)?.[sheet.list][sheet.index] ?? '';
  const others = live(draft).filter((x) => x.key !== sheet.key && linkOf(x, sheet.termId));
  return (
    <ActionSheet title={s2.entryMenu(entry)} onClose={onClose}>
      {others.length > 0 && <p className="px-4.5 pt-2 pb-1 text-xs text-muted">{s2.moveEntryTo}</p>}
      {others.map((x) => (
        <SheetButton key={x.key} onClick={() => onMove(x.key)}>
          <span className="grid h-5.5 w-5.5 place-items-center rounded-full bg-surface-2 text-xs font-semibold">
            {x.letter}
          </span>
          <span className="truncate">{meaningName(draft, x) || s2.meaning(x.letter)}</span>
        </SheetButton>
      ))}
      <SheetButton danger onClick={onDelete}>
        <span aria-hidden="true">✕</span> {s2.deleteEntry}
      </SheetButton>
    </ActionSheet>
  );
}

/** A merge where both meanings have a gloss in a language: which one stays. */
function GlossChoice({
  ask,
  draft,
  languages,
  onChange,
}: {
  ask: MergeAsk;
  draft: ResolveDraft;
  languages: readonly AdminLanguage[];
  onChange: (code: string, fromOne: boolean) => void;
}) {
  const from = meaningOf(draft, ask.from);
  const into = meaningOf(draft, ask.into);
  return (
    <div className="mt-3 flex flex-col gap-3">
      {ask.langs.map((code) => {
        const l = languages.find((x) => x.code === code);
        return (
          <fieldset key={code} className="flex flex-col gap-1.5">
            <legend className="mb-1 text-sm text-muted">{s2.glossIn(l?.name ?? code)}</legend>
            {[
              { one: into, fromOne: false },
              { one: from, fromOne: true },
            ].map(({ one, fromOne }) => (
              <label key={one.key} className="flex items-start gap-2">
                <input
                  type="radio"
                  name={`gloss-${code}`}
                  checked={(ask.take[code] ?? false) === fromOne}
                  onChange={() => onChange(code, fromOne)}
                  className="mt-1"
                />
                <span>
                  <span className="font-semibold">{one.letter}:</span>{' '}
                  <span lang={code} dir={l?.dir}>
                    {one.glosses[code]}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
    </div>
  );
}

/** Leaving the page with unsaved changes asks first, as in the term editor. */
function LeaveGuard({ active, skip }: { active: boolean; skip: { current: boolean } }) {
  const blocker = useLeaveGuard(active, skip);
  return blocker.state === 'blocked' ? (
    <ConfirmDialog
      title={s.editor.leaveTitle}
      body={s.editor.leaveBody}
      confirmLabel={s.editor.leave}
      cancelLabel={s.editor.stay}
      danger
      onCancel={() => blocker.reset()}
      onConfirm={() => blocker.proceed()}
    />
  ) : null;
}
