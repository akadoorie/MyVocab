import type {
  AdminLanguage,
  AdminMeaning,
  AdminTerm,
  AdminTopic,
  NewMeaning,
} from '@myvocab/contracts';
import {
  buildCard,
  emphasisIssue,
  isPlayable,
  strategyFor,
  parseEmphasis,
  TERM_LIMITS,
  type CardSide,
} from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router';
import { Button3D } from '../../components/Button3D';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { ApiError } from '../../lib/api';
import { adminStrings as s } from '../../strings-admin';
import { CardLabelsProvider } from '../practice/card-labels';
import type { CardView } from '../practice/card-view';
import { FlipCard } from '../practice/FlipCard';
import { adminApi, errorMessage } from './admin-api';
import { CollapsibleSection } from './CollapsibleSection';
import {
  glossShown,
  listsShown,
  literalLanguageShown,
  literalShown,
  rowShown,
  termShown,
  warningShown,
  type EditorView,
} from './editor-view';
import { ListEditor } from './ListEditor';
import { PHONE_CARD_HEIGHT, PHONE_CARD_WIDTH, PhoneFrame } from './PhoneFrame';
import {
  PreviewDraftProvider,
  previewTermData,
  useReportDraft,
  withDraft,
  type PreviewDrafts,
} from './preview-drafts';
import {
  literalSummary,
  meaningSummary,
  termDetailsSummary,
  warningSection,
} from './section-summaries';
import {
  GlossField,
  languagesFor,
  MeaningGuard,
  TermFields,
  TermPicker,
  useCatalog,
  type GuardMeaning,
  type TermFieldsValue,
} from './term-parts';
import { Badge, ErrorState, ghostButton, IdBadge, inputClass, Loading, PageTitle } from './ui';

const isStale = (e: unknown) =>
  e instanceof ApiError &&
  e.code === 'CONFLICT' &&
  (e.details as { reason?: string } | undefined)?.reason === 'stale';

/** `/admin/terms/:id`: the full editor (FR-A11/12, PRD §7). */
export function TermEditorPage() {
  const id = useParams().id ?? '';
  const termQuery = useQuery({
    queryKey: ['admin', 'term', id],
    queryFn: () => adminApi.term(id),
    enabled: id.length > 0,
  });
  const catalog = useCatalog();
  if (termQuery.isError) {
    const notFound =
      termQuery.error instanceof ApiError &&
      (termQuery.error.status === 404 || termQuery.error.status === 400);
    return notFound ? (
      <div className="flex flex-col gap-3">
        <p>{s.editor.notFound}</p>
        <Link to="/admin/terms" className="text-accent">
          ← {s.editor.back}
        </Link>
      </div>
    ) : (
      <ErrorState onRetry={() => void termQuery.refetch()} />
    );
  }
  if (!termQuery.data || !catalog.ready) return <Loading />;
  return (
    <Editor
      key={termQuery.data.termId}
      term={termQuery.data}
      languages={catalog.languages}
      topics={catalog.topics}
    />
  );
}

/** Kept with the history entry when one term's editor opens another: the "← Back to …" link. */
type FromTerm = { termId: string; text: string; lang: string };

/** A link to another term's editor that remembers the term it was opened from. */
function TermLink({
  from,
  termId,
  className,
  label,
  children,
}: {
  from: AdminTerm;
  termId: string;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  const state: { from: FromTerm } = {
    from: { termId: from.termId, text: from.text, lang: from.lang },
  };
  return (
    <Link to={`/admin/terms/${termId}`} state={state} aria-label={label} className={className}>
      {children}
    </Link>
  );
}

/**
 * In a closed meaning's row (D-151): the other terms on this meaning, as links, so moving between
 * parallel terms takes one click. (They replace the "Same meaning" strip under the title.)
 */
function MeaningLinks({
  term,
  meaning,
  n,
  languages,
  view,
  onCard,
}: {
  term: AdminTerm;
  meaning: AdminMeaning;
  n: number;
  languages: AdminLanguage[];
  view: EditorView;
  onCard: boolean;
}) {
  // The chosen card's terms only (D-153): its translations, and the synonyms once on the card.
  const terms = meaning.terms.filter((t) => termShown(t.lang, view, onCard));
  const dirOf = (lang: string) => languages.find((l) => l.code === lang)?.dir ?? 'ltr';
  return (
    <nav
      aria-label={`${s.editor.sameMeaning} · ${s.editor.meaning(n)}`}
      title={s.editor.alsoUsedByHelp}
      className="flex flex-wrap items-center gap-2"
    >
      {terms.map((t) => (
        // A grey chip says why in its tooltip, above the row's own. The tooltip is on a wrapper: on the
        // link, a screen reader would read "Card: No" twice.
        <span
          key={t.termId}
          className="inline-flex"
          title={t.isCard ? undefined : `${s.editor.termCardNo}\n${s.editor.alsoUsedByHelp}`}
        >
          <TermLink
            from={term}
            termId={t.termId}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors hover:border-accent hover:text-accent ${t.isCard ? 'border-border' : 'border-dashed border-border text-muted'}`}
          >
            <bdi lang={t.lang} dir={dirOf(t.lang)}>
              {t.text}
            </bdi>
            <span className="text-xs text-muted" translate="no">
              {t.lang}
            </span>
            {!t.isCard && <span className="sr-only">{s.editor.termCardNo}</span>}
            {t.awaitingApproval && <Badge tone="hint">{s.terms.awaitingBadge}</Badge>}
            <span aria-hidden="true">↗</span>
          </TermLink>
        </span>
      ))}
    </nav>
  );
}

const fieldsOf = (t: AdminTerm): TermFieldsValue => ({
  text: t.text,
  isCard: t.isCard,
  inSampleSet: t.inSampleSet,
  topicIds: t.topicIds,
});

/** Every change goes through here: run it, then show the term as the server has it now. */
function useTermActions(term: AdminTerm) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = ['admin', 'term', term.termId];
  const latest = useRef(term);
  useEffect(() => {
    latest.current = term;
  }, [term]);
  // One change at a time, each with the newest version.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const refresh = async () => {
    const fresh = await adminApi.term(term.termId).catch(() => null);
    if (fresh) {
      latest.current = fresh;
      queryClient.setQueryData(key, fresh);
    }
    void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'preview', term.termId] });
  };

  function run(change: (current: AdminTerm) => Promise<unknown>): Promise<boolean> {
    const next = queue.current.then(async () => {
      try {
        const result = await change(latest.current);
        if (result && typeof result === 'object' && 'termId' in result && 'meanings' in result) {
          latest.current = result as AdminTerm;
          queryClient.setQueryData(key, result);
          void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
          void queryClient.invalidateQueries({ queryKey: ['admin', 'preview', term.termId] });
        } else {
          await refresh();
        }
        return true;
      } catch (e) {
        if (isStale(e)) {
          const meaning = (e as ApiError).message.includes('meaning');
          toast.show({ message: meaning ? s.editor.meaningConflict : s.editor.conflict });
          await refresh();
        } else {
          toast.show({ message: errorMessage(e, s.common.genericError) });
        }
        return false;
      }
    });
    queue.current = next;
    return next;
  }
  return { run, latest };
}

function Editor({
  term,
  languages,
  topics,
}: {
  term: AdminTerm;
  languages: AdminLanguage[];
  topics: AdminTopic[];
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  // Opened from another term's editor: a way straight back to it (the browser's Back does the same).
  const from = (useLocation().state as { from?: FromTerm } | null)?.from;
  const back = useBackFrom();
  // Each term opens at its top, where its linked terms are (the editor remounts per term).
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  }, []);
  const { run, latest } = useTermActions(term);
  // "+ Add a meaning" opens a draft box under the heading; it is saved (last) with its first
  // translation or gloss, and that meaning then flashes where it landed (D-147).
  const [newMeaning, setNewMeaning] = useState(false);
  const newMeaningRef = useRef<HTMLDivElement>(null);
  // The sections open on this visit (D-150): all closed when a term opens; keys are "details",
  // "literal" and each meaning's id.
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(() => new Set());
  const isOpen = (key: string) => openSections.has(key);
  const toggle = (key: string) =>
    setOpenSections((o) => {
      const next = new Set(o);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const [flashed, setFlashed] = useState<{ id: string; n: number } | null>(null);
  // A meaning the page scrolls to and flashes opens first.
  const flashMeaning = (id: string | undefined) => {
    if (!id) return;
    setOpenSections((o) => new Set(o).add(id));
    setFlashed((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  };
  const [fields, setFields] = useState<TermFieldsValue>(() => fieldsOf(term));
  const [savingFields, setSavingFields] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const own = languages.find((l) => l.code === term.lang);
  const dir = own?.dir ?? 'ltr';
  const dirty = JSON.stringify(fields) !== JSON.stringify(fieldsOf(term));
  // Unsaved edits the preview shows (D-141); the term's text comes from the term box.
  const [drafts, setDrafts] = useState<PreviewDrafts>({});
  const setDraft = useCallback(
    (key: string, value: unknown) => setDrafts((d) => withDraft(d, key, value)),
    [],
  );
  const previewText = fields.text.trim() || term.text;
  // Card, Sample set and topics count too: the preview's "who plays it" line shows them (D-151).
  const unsaved = Object.keys(drafts).length > 0 || previewText !== term.text || dirty;
  // Leaving with anything unsaved asks first (D-147); deleting the term has its own confirm.
  const deleting = useRef(false);
  const blocker = useLeaveGuard(dirty || unsaved || newMeaning, deleting);
  // The card as it will be once saved: built here by the same card builder the server uses.
  const previewData = useMemo(
    () => previewTermData(term, drafts, previewText),
    [term, drafts, previewText],
  );
  // The answer language the preview shows; the editor shows only the fields of that card (D-153).
  const answerOptions = [...languages.filter((l) => l.code !== term.lang), ...(own ? [own] : [])];
  // Opens on the first ready translation language (as saved, so it doesn't jump while typing).
  const savedTranslations = answerOptions.filter(
    (l) => l.code !== term.lang && term.playableTargets.includes(l.code),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const target =
    answerOptions.find((l) => l.code === chosen) ??
    savedTranslations.find((l) => l.isActive) ??
    savedTranslations[0] ??
    answerOptions[0];
  const view: EditorView = { own: term.lang, view: target?.code ?? term.lang };
  const ready = (code: string) => isPlayable(previewData, code);
  // A meaning is on the chosen card once it has something in its language, unsaved edits
  // included (the New meaning draft is "new-meaning"); until then it shows only what can put it
  // there (D-154).
  const strategy = strategyFor(term.lang, view.view);
  const onCard = (meaningId: string) => {
    const m = previewData.meanings.find((x) => x.meaningId === meaningId);
    return m !== undefined && strategy.meaning(previewData, m, view.view) !== null;
  };
  const cardReady = ready(view.view);
  const sectionKeys = [
    'details',
    ...term.meanings.map((m) => m.meaningId),
    ...(literalShown(view, cardReady) ? ['literal'] : []),
  ];
  const mostlyOpen = sectionKeys.filter(isOpen).length > sectionKeys.length / 2;
  // ⚠ N counts the warnings about fields this card shows; the Warnings list has them all.
  const warningsIn = (section: 'details' | 'literal' | number) =>
    term.warnings.filter(
      (w) =>
        warningSection(w.path) === section &&
        warningShown(w.path, view, (i) => onCard(term.meanings[i]?.meaningId ?? ''), cardReady),
    ).length;

  async function saveFields() {
    setSavingFields(true);
    const base = fieldsOf(term);
    const patch: Partial<TermFieldsValue> = {};
    for (const k of Object.keys(fields) as (keyof TermFieldsValue)[]) {
      if (JSON.stringify(fields[k]) !== JSON.stringify(base[k]))
        Object.assign(patch, { [k]: fields[k] });
    }
    const ok = await run((t) => adminApi.patchTerm(t.termId, { version: t.version, ...patch }));
    setSavingFields(false);
    if (ok) toast.show({ message: s.editor.saved });
  }
  // A refresh from the server (another save, a conflict) shows what is stored, unless the term box
  // has unsaved typing, which is kept.
  const base = useRef(fieldsOf(term));
  useEffect(() => {
    const before = JSON.stringify(base.current);
    const next = fieldsOf(term);
    base.current = next;
    setFields((current) => (JSON.stringify(current) === before ? next : current));
  }, [term]);

  return (
    // Wide screens (D-141): two columns from the top. On the left the header (links, term, "Same
    // meaning"), pinned while the page scrolls the sections under it; on the right the warnings and
    // the preview, level with the term and pinned too. Narrower: one column, preview after Literally.
    <PreviewDraftProvider value={setDraft}>
      <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(25rem,1fr)_minmax(0,41rem)] xl:items-start xl:gap-x-6">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Narrower screens: only its last row (the answer language) is pinned, so the box itself
              steps aside (display: contents) and that row sticks within the column. */}
          <div
            data-editor-pinned
            className="page-bg contents xl:sticky xl:top-[var(--admin-top,0px)] xl:z-20 xl:-mt-6 xl:flex xl:flex-col xl:gap-6 xl:pt-6 xl:pb-2"
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              {/* Opened from the Terms list: back to it as it was left (its filters, its page),
                  instead of "All terms"; from another page (Quick add): both (D-157). */}
              {back?.path === '/admin/terms' ? (
                <BackLink text={s.nav.backTo(back.label)} />
              ) : (
                <Link to="/admin/terms" className="text-accent">
                  ← {s.editor.back}
                </Link>
              )}
              {back && back.path !== '/admin/terms' && <BackLink text={s.nav.backTo(back.label)} />}
              {from && (
                <button
                  type="button"
                  className="cursor-pointer text-accent"
                  onClick={() => void navigate(-1)}
                >
                  <span aria-hidden="true">←</span> {s.editor.backTo}
                  <bdi lang={from.lang}>{from.text}</bdi>
                  {s.editor.backToEnd}
                </button>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <PageTitle>
                  {/* A visual label: the heading's name stays the term itself. */}
                  <span className="me-2 text-hint" aria-hidden="true">
                    {s.editor.termLabel}
                  </span>
                  <bdi lang={term.lang} dir={dir}>
                    {term.text}
                  </bdi>
                </PageTitle>
                <span className="text-sm text-muted">
                  {own?.name ?? term.lang} · {s.editor.version(term.version)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <IdBadge id={term.termId} />
                {term.savedCount > 0 && <Badge>{s.editor.savedBy(term.savedCount)}</Badge>}
              </div>
            </div>
            {target && (
              <AnswerLanguagePicker
                options={answerOptions}
                target={target}
                ready={ready}
                onChoose={setChosen}
              />
            )}
          </div>

          {term.awaitingApproval && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-hint p-4">
              <p className="text-sm text-hint">{s.editor.awaiting}</p>
              <Button3D
                onClick={() =>
                  void run((t) => adminApi.approveTerm(t.termId)).then(
                    (ok) => ok && toast.show({ message: s.editor.approved }),
                  )
                }
              >
                {s.editor.approve}
              </Button3D>
            </div>
          )}

          <div className="-mb-3 flex justify-end">
            <button
              type="button"
              className={ghostButton}
              onClick={() => setOpenSections(mostlyOpen ? new Set() : new Set(sectionKeys))}
            >
              {mostlyOpen ? s.editor.collapseAll : s.editor.expandAll}
            </button>
          </div>

          <CollapsibleSection
            title={s.editor.termDetails}
            summary={termDetailsSummary(term, dir)}
            open={isOpen('details')}
            onToggle={() => toggle('details')}
            warnings={warningsIn('details')}
            unsaved={dirty}
            testId="section-details"
          >
            <div className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <p className="text-sm text-muted">{s.editor.language}</p>
                <p className="font-medium">{own?.name ?? term.lang}</p>
                <p className="text-xs text-muted">{s.editor.languageFixed}</p>
                {own && !own.isActive && (
                  <p className="mt-1 text-xs text-dontknow">
                    {s.editor.inactiveLanguageNote(own.name)}
                  </p>
                )}
              </div>
              <TermFields
                value={fields}
                onChange={setFields}
                topics={topics}
                errors={{}}
                lang={term.lang}
                dir={dir}
              />
              <div className="flex flex-wrap items-center gap-3 md:col-span-2">
                <Button3D
                  disabled={!dirty || savingFields || !fields.text.trim()}
                  onClick={() => void saveFields()}
                >
                  {savingFields ? s.common.saving : s.editor.saveTerm}
                </Button3D>
                {/* Back to what is saved: the text, Card, Sample set and topics. */}
                <button
                  type="button"
                  onClick={() => setFields(fieldsOf(term))}
                  disabled={!dirty || savingFields}
                  className="min-h-11 rounded-[10px] border border-border px-4 disabled:opacity-40"
                >
                  {s.common.cancel}
                </button>
              </div>
            </div>
          </CollapsibleSection>

          <section aria-label={s.editor.meanings} className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-hint">{s.editor.meanings}</h2>
              <button
                type="button"
                className={ghostButton}
                disabled={!newMeaning && term.meanings.length >= TERM_LIMITS.meaningsMax}
                onClick={() => {
                  // Already open: show it again rather than adding a second one.
                  if (newMeaning) flashBox(newMeaningRef.current);
                  else setNewMeaning(true);
                }}
              >
                + {s.editor.addMeaning}
              </button>
            </div>
            {newMeaning && (
              <NewMeaningBox
                boxRef={newMeaningRef}
                term={term}
                termText={previewText}
                languages={languages}
                view={view}
                onCard={onCard('new-meaning')}
                run={run}
                onCancel={() => setNewMeaning(false)}
                onSaved={() => {
                  setNewMeaning(false);
                  flashMeaning(latest.current.meanings.at(-1)?.meaningId);
                }}
              />
            )}
            {term.meanings.length === 0 && !newMeaning && (
              <p className="text-sm text-muted">{s.editor.noMeanings}</p>
            )}
            {term.meanings.map((m, i) => (
              <MeaningBox
                key={m.meaningId}
                term={term}
                termText={previewText}
                meaning={m}
                index={i}
                languages={languages}
                view={view}
                onCard={onCard(m.meaningId)}
                run={run}
                flash={flashed?.id === m.meaningId ? flashed.n : 0}
                open={isOpen(m.meaningId)}
                onToggle={() => toggle(m.meaningId)}
                warnings={warningsIn(i)}
                unsaved={Object.keys(drafts).some(
                  (k) =>
                    k.startsWith(`gloss:${m.meaningId}:`) ||
                    k.startsWith(`terms:${m.meaningId}:`) ||
                    k === `hints:${m.meaningId}` ||
                    k === `otherSynonyms:${m.meaningId}`,
                )}
              />
            ))}
          </section>

          {/* Only translation cards show Literally (D-153); hidden, its draft stays. */}
          <div hidden={!literalShown(view, cardReady)}>
            <LiteralSection
              term={term}
              languages={languages}
              view={view}
              run={run}
              open={isOpen('literal')}
              onToggle={() => toggle('literal')}
              warnings={warningsIn('literal')}
            />
          </div>

          {/* Wide screens: at the end of the editing column (below, it follows the preview). */}
          <div className="hidden border-t border-border pt-6 xl:block">
            <Button3D variant="dontknow" onClick={() => setConfirmDelete(true)}>
              {s.editor.deleteTerm}
            </Button3D>
          </div>
        </div>

        {/* Wide screens: it scrolls on its own; focusable, so the keyboard can scroll it too (the
            answer-language buttons, once in it, are in the term header now, D-153). */}
        <aside
          // A scrollable region with nothing focusable in it needs its own tab stop (axe:
          // scrollable-region-focusable, WCAG 2.1.1).
          // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex
          tabIndex={0}
          className="flex flex-col gap-6 rounded-[14px] outline-offset-4 focus-visible:outline-2 focus-visible:outline-accent xl:sticky xl:top-[calc(var(--admin-top,0px)+4.25rem)] xl:col-start-2 xl:row-start-1 xl:mt-11 xl:max-h-[calc(100dvh-var(--admin-top,0px)-5.25rem)] xl:self-start xl:overflow-y-auto xl:overscroll-contain xl:pr-4 xl:[scrollbar-gutter:stable]"
        >
          <section
            aria-label={s.editor.warnings}
            className="rounded-[14px] border border-border bg-surface p-5 xl:order-last"
          >
            <h2 className="mb-2 text-lg font-semibold text-hint">{s.editor.warnings}</h2>
            {term.warnings.length === 0 ? (
              <p className="text-sm text-muted">{s.editor.noWarnings}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {term.warnings.map((w, i) => (
                  <li
                    key={`${w.path}-${w.code}-${i}`}
                    className="rounded-full border border-hint px-3 py-1 text-sm text-hint"
                  >
                    {w.message}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {target && (
            <Preview
              term={term}
              languages={languages}
              data={previewData}
              target={target}
              ready={ready(target.code)}
              unsaved={unsaved}
              play={{
                isCard: fields.isCard,
                inSampleSet: fields.inSampleSet,
                topicNames: fields.topicIds
                  .map((id) => topics.find((t) => t.id === id)?.name)
                  .filter((name): name is string => name !== undefined),
              }}
            />
          )}
        </aside>

        <div className="self-start border-t border-border pt-6 xl:hidden">
          <Button3D variant="dontknow" onClick={() => setConfirmDelete(true)}>
            {s.editor.deleteTerm}
          </Button3D>
        </div>
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title={s.editor.deleteTitle(term.text)}
          body={s.editor.deleteBody}
          confirmLabel={s.editor.deleteTerm}
          cancelLabel={s.common.cancel}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            adminApi
              .deleteTerm(term.termId)
              .then(() => {
                void queryClient.invalidateQueries({ queryKey: ['admin'] });
                toast.show({ message: s.editor.deleted });
                deleting.current = true;
                navigate('/admin/terms');
              })
              .catch((e: unknown) => {
                setConfirmDelete(false);
                toast.show({ message: errorMessage(e, s.common.genericError) });
              });
          }}
        />
      )}
      {blocker.state === 'blocked' && (
        <ConfirmDialog
          title={s.editor.leaveTitle}
          body={s.editor.leaveBody}
          confirmLabel={s.editor.leave}
          cancelLabel={s.editor.stay}
          danger
          onCancel={() => blocker.reset()}
          onConfirm={() => blocker.proceed()}
        />
      )}
    </PreviewDraftProvider>
  );
}

/**
 * With unsaved changes, a move to another page in the app asks first (our dialog, from the
 * returned blocker); closing the tab or reloading gets the browser's own question (D-147).
 */
function useLeaveGuard(active: boolean, skip: { current: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      active &&
      !skip.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (!active) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [active]);
  return blocker;
}

const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Scrolls a meaning box's top into view just under whatever is pinned above it (the admin bar, and
 * the term header on wide screens or its answer-language row below), then flashes it (the flash
 * restarts if it is still running).
 */
function flashBox(el: HTMLElement | null) {
  if (!el) return;
  const pinned = Math.max(
    parseFloat(getComputedStyle(el).getPropertyValue('--admin-top')) || 0,
    ...[...document.querySelectorAll<HTMLElement>('[data-editor-pinned]')]
      .filter((p) => getComputedStyle(p).position === 'sticky')
      .map((p) => p.getBoundingClientRect().bottom),
  );
  const top = el.getBoundingClientRect().top;
  if (top < pinned + 8 || top > window.innerHeight * 0.6) {
    window.scrollTo({
      top: window.scrollY + top - pinned - 16,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }
  el.classList.remove('meaning-flash');
  void el.offsetWidth; // a reflow, so the animation starts again
  el.classList.add('meaning-flash');
}

type Run = (change: (current: AdminTerm) => Promise<unknown>) => Promise<boolean>;

/**
 * A meaning's language rows, a line between each two shown: rows the chosen card doesn't show are
 * hidden (D-153), so the line can't simply go under every row but the last.
 */
const languageRows =
  'flex flex-col -my-4 [&>:not([hidden])~:not([hidden])]:border-t [&>:not([hidden])~:not([hidden])]:border-border';
const languageRow = 'grid gap-3 py-4 md:grid-cols-[8rem_1fr]';

/**
 * A meaning's rows: the chosen card's language first (D-154), so the rows that appear once the
 * meaning is on the card come below the field being typed in, not above it; then the editor's order.
 */
function rowsInOrder(own: string, languages: AdminLanguage[], view: EditorView) {
  const ordered = languagesFor(own, languages);
  return [
    ...ordered.filter((l) => l.code === view.view),
    ...ordered.filter((l) => l.code !== view.view),
  ];
}

/** What a draft meaning holds until "Save meaning" (D-148), per language where it applies. */
type MeaningDraft = {
  glosses: Record<string, string>;
  /** Translations, and synonyms in the term's own language, added with Enter. */
  chips: Record<string, string[]>;
  /** Text typed in a translation or synonym box but not added yet: saved too. */
  typed: Record<string, string>;
  hints: string[];
  otherSynonyms: string[];
  typedHint: string;
  typedOtherSynonym: string;
};
const emptyMeaningDraft = (): MeaningDraft => ({
  glosses: {},
  chips: {},
  typed: {},
  hints: [],
  otherSynonyms: [],
  typedHint: '',
  typedOtherSynonym: '',
});
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const filled = (text: string | undefined) => (text ?? '').trim().length > 0;
/** A list with its typed entry (once: it may have just been added). */
const withTyped = (list: string[], typed: string) =>
  filled(typed) && !list.some((e) => sameText(e, typed)) ? [...list, typed.trim()] : list;

/**
 * What the draft holds, as Save meaning sends it (and the preview shows it): typed text included,
 * empty fields left out, languages in the editor's order.
 */
function meaningContentOf(draft: MeaningDraft, codes: readonly string[]): Required<NewMeaning> {
  const translations: Record<string, string[]> = {};
  for (const code of codes) {
    const list = withTyped(draft.chips[code] ?? [], draft.typed[code] ?? '');
    if (list.length > 0) translations[code] = list;
  }
  const glosses = Object.fromEntries(
    Object.entries(draft.glosses)
      .map(([code, text]) => [code, text.trim()] as const)
      .filter(([, text]) => text.length > 0),
  );
  return {
    glosses,
    translations,
    hints: withTyped(draft.hints, draft.typedHint),
    otherSynonyms: withTyped(draft.otherSynonyms, draft.typedOtherSynonym),
  };
}

/**
 * "+ Add a meaning" (D-147, D-148): a draft under the heading. Everything in it (glosses,
 * translations, synonyms, hints, other synonyms, and text typed but not added yet) stays on the
 * screen until **Save meaning**, which saves it all in one step as the last meaning. Save meaning
 * needs something a card can show: a gloss in any language (D-153), or a translation.
 * Like a saved meaning, it shows only the preview card's fields; hidden ones keep their text.
 */
function NewMeaningBox({
  boxRef,
  term,
  termText,
  languages,
  view,
  onCard,
  run,
  onCancel,
  onSaved,
}: {
  boxRef: RefObject<HTMLDivElement | null>;
  term: AdminTerm;
  /** The term's text as typed, unsaved too: the hints bold it (D-175). */
  termText: string;
  languages: AdminLanguage[];
  view: EditorView;
  /** The draft is on the preview's card (D-154). */
  onCard: boolean;
  run: Run;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<MeaningDraft>(emptyMeaningDraft);
  const [busy, setBusy] = useState(false);
  const [guard, setGuard] = useState<{
    text: string;
    lang: string;
    meanings: GuardMeaning[];
  } | null>(null);
  const [confirmJoin, setConfirmJoin] = useState<string | null>(null);
  const ordered = rowsInOrder(term.lang, languages, view);
  // Opening it shows where it is and moves focus to it.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    flashBox(boxRef.current);
  }, [boxRef]);

  const isOther = (code: string) => code !== term.lang;
  const content = meaningContentOf(
    draft,
    ordered.map((l) => l.code),
  );
  // The preview shows the draft as the last meaning, as it will be once saved (D-148).
  const empty =
    Object.keys(content.glosses).length === 0 &&
    Object.keys(content.translations).length === 0 &&
    content.hints.length === 0 &&
    content.otherSynonyms.length === 0;
  useReportDraft('newMeaning', empty ? undefined : content);
  const canSave =
    Object.values(draft.glosses).some(filled) ||
    Object.entries(draft.chips).some(([code, list]) => isOther(code) && list.length > 0) ||
    Object.entries(draft.typed).some(([code, text]) => isOther(code) && filled(text));

  /** The term's other meanings a text already has (the guard), or none. */
  async function meaningsOf(lang: string, text: string): Promise<GuardMeaning[]> {
    const found = await adminApi.lookup(lang, text).catch(() => null);
    return (
      found?.term?.meanings.filter(
        (m) => !term.meanings.some((x) => x.meaningId === m.meaningId),
      ) ?? []
    );
  }

  const addChip = (lang: string, text: string) =>
    setDraft((d) => {
      const list = d.chips[lang] ?? [];
      if (list.some((t) => sameText(t, text))) return d;
      return { ...d, chips: { ...d.chips, [lang]: [...list, text.trim()] } };
    });

  /** Enter in a translation or synonym box: a chip in the draft, unless the guard asks first. */
  async function onEnter(lang: string, text: string): Promise<boolean> {
    const meanings = await meaningsOf(lang, text);
    if (meanings.length > 0) setGuard({ text, lang, meanings });
    else addChip(lang, text);
    return true;
  }

  async function saveMeaning() {
    if (!canSave || busy) return;
    setBusy(true);
    try {
      // Typed but not added yet: the guard looks at it too; if it asks, nothing is saved yet.
      for (const [lang, text] of Object.entries(draft.typed)) {
        if (!filled(text)) continue;
        const meanings = await meaningsOf(lang, text.trim());
        if (meanings.length > 0) {
          setGuard({ text: text.trim(), lang, meanings });
          return;
        }
      }
      const hintIssue = content.hints.map((h) => emphasisIssue(h)).find((m) => m !== null);
      if (hintIssue) {
        toast.show({ message: hintIssue });
        return;
      }
      const ok = await run((t) => adminApi.addNewMeaning(t.termId, content));
      if (ok) {
        toast.show({ message: s.editor.meaningSaved });
        onSaved();
      }
    } finally {
      setBusy(false);
    }
  }

  /** Anything in the draft besides the text the guard asked about. */
  const hasOtherContent = (lang: string, text: string) =>
    Object.values(draft.glosses).some(filled) ||
    Object.values(draft.chips).some((list) => list.length > 0) ||
    Object.entries(draft.typed).some(
      ([code, typed]) => filled(typed) && !(code === lang && sameText(typed, text)),
    ) ||
    draft.hints.length > 0 ||
    draft.otherSynonyms.length > 0 ||
    filled(draft.typedHint) ||
    filled(draft.typedOtherSynonym);

  const join = (meaningId: string) =>
    void run((t) => adminApi.addMeaning(t.termId, meaningId)).then((ok) => {
      if (!ok) return;
      toast.show({ message: s.editor.guardJoined });
      onSaved();
    });

  const actions = (
    <div className="flex flex-wrap items-center gap-3">
      <Button3D disabled={!canSave || busy} onClick={() => void saveMeaning()}>
        {busy ? s.common.saving : s.editor.saveMeaning}
      </Button3D>
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="min-h-11 rounded-[10px] border border-border px-4 disabled:opacity-40"
      >
        {s.editor.cancelNewMeaning}
      </button>
      {!canSave && <span className="text-sm text-muted">{s.editor.saveMeaningNeeds}</span>}
    </div>
  );

  return (
    <div
      ref={boxRef}
      className="flex flex-col gap-4 rounded-[14px] border-2 border-dashed border-accent bg-surface p-5"
      data-testid="meaning-new"
    >
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 ref={heading} tabIndex={-1} className="font-semibold text-accent outline-none">
            {s.editor.newMeaning}
          </h3>
          <Badge tone="hint">{s.editor.newMeaningBadge}</Badge>
        </div>
        <p className="text-sm text-muted">
          {parseEmphasis(s.editor.newMeaningHelp).map((part, i) =>
            part.bold ? (
              <strong key={i} className="font-semibold text-text">
                {part.text}
              </strong>
            ) : (
              part.text
            ),
          )}
        </p>
      </div>
      {actions}

      <div className={languageRows}>
        {ordered.map((l) => {
          const isOwn = l.code === term.lang;
          const kind = isOwn ? s.editor.synonyms : s.editor.translations;
          const chips = draft.chips[l.code] ?? [];
          // Another language: its translations first, then its gloss (D-155); the term's own
          // language keeps its gloss first (the gloss card needs it).
          const gloss = (
            <div hidden={!glossShown(l.code, view)}>
              <p className="mb-1 text-sm text-muted">{s.editor.gloss}</p>
              <textarea
                lang={l.code}
                dir={l.dir}
                rows={2}
                aria-label={s.editor.addGloss(l.name)}
                value={draft.glosses[l.code] ?? ''}
                maxLength={TERM_LIMITS.glossMax}
                placeholder={s.editor.glossPlaceholder}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    glosses: { ...d.glosses, [l.code]: e.target.value },
                  }))
                }
                className={`${inputClass} w-full py-2`}
              />
            </div>
          );
          return (
            <div key={l.code} hidden={!rowShown(l.code, view, onCard)} className={languageRow}>
              <p className="font-medium">
                {l.name}{' '}
                {!l.isActive && (
                  <span className="text-xs text-dontknow">{s.editor.inactiveShort}</span>
                )}
              </p>
              <div className="flex min-w-0 flex-col gap-3">
                {isOwn && gloss}
                <div hidden={!termShown(l.code, view, onCard)}>
                  <p className="mb-1 text-sm text-muted">{kind}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    {isOwn && (
                      <span className="rounded-full border border-accent px-3 py-1 text-sm text-accent">
                        <bdi lang={term.lang}>{term.text}</bdi>
                      </span>
                    )}
                    {chips.map((text) => (
                      <span
                        key={text}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm"
                      >
                        <bdi lang={l.code} dir={l.dir}>
                          {text}
                        </bdi>
                        <button
                          type="button"
                          aria-label={s.editor.removeChip(text)}
                          className="ms-1 rounded px-1 text-muted hover:text-dontknow"
                          onClick={() =>
                            setDraft((d) => ({
                              ...d,
                              chips: {
                                ...d.chips,
                                [l.code]: (d.chips[l.code] ?? []).filter((t) => t !== text),
                              },
                            }))
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <TermPicker
                      lang={l.code}
                      dir={l.dir}
                      label={s.editor.addTermLabel(kind, l.name)}
                      exclude={[...chips, ...(isOwn ? [term.text] : [])]}
                      disabled={busy || chips.length >= TERM_LIMITS.termsPerLanguageMax}
                      onAdd={(text) => onEnter(l.code, text)}
                      typed={draft.typed[l.code] ?? ''}
                      onTypedChange={(value) =>
                        setDraft((d) => ({ ...d, typed: { ...d.typed, [l.code]: value } }))
                      }
                    />
                  </div>
                </div>
                {!isOwn && gloss}
                {isOwn && (
                  <div hidden={!listsShown(onCard)} className="flex flex-col gap-3">
                    <ListEditor
                      label={s.editor.otherSynonyms}
                      entries={draft.otherSynonyms}
                      lang={l.code}
                      dir={l.dir}
                      maxEntries={TERM_LIMITS.otherSynonyms.maxEntries}
                      maxLength={TERM_LIMITS.otherSynonyms.entryMax}
                      addLabel={s.editor.addToDraft}
                      onSave={(otherSynonyms) => {
                        setDraft((d) => ({ ...d, otherSynonyms }));
                        return Promise.resolve(true);
                      }}
                      typed={draft.typedOtherSynonym}
                      onTypedChange={(typedOtherSynonym) =>
                        setDraft((d) => ({ ...d, typedOtherSynonym }))
                      }
                    />
                    <ListEditor
                      label={s.editor.hints}
                      fieldHelp={s.editor.hintsHelp}
                      validate={emphasisIssue}
                      emphasisTerm={termText}
                      entries={draft.hints}
                      lang={l.code}
                      dir={l.dir}
                      maxEntries={TERM_LIMITS.hints.maxEntries}
                      maxLength={TERM_LIMITS.hints.entryMax}
                      addLabel={s.editor.addToDraft}
                      onSave={(hints) => {
                        setDraft((d) => ({ ...d, hints }));
                        return Promise.resolve(true);
                      }}
                      typed={draft.typedHint}
                      onTypedChange={(typedHint) => setDraft((d) => ({ ...d, typedHint }))}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {actions}

      {guard && (
        <MeaningGuard
          text={guard.text}
          meanings={guard.meanings}
          onCancel={() => setGuard(null)}
          onNew={() => {
            // A new meaning after all: the text becomes a chip; Save meaning saves it.
            const { lang, text } = guard;
            setGuard(null);
            addChip(lang, text);
            setDraft((d) =>
              sameText(d.typed[lang] ?? '', text) ? { ...d, typed: { ...d.typed, [lang]: '' } } : d,
            );
          }}
          onJoin={(meaningId) => {
            const { lang, text } = guard;
            setGuard(null);
            // Joining saves only the join: the rest of the draft would be lost, so ask first.
            if (hasOtherContent(lang, text)) setConfirmJoin(meaningId);
            else join(meaningId);
          }}
        />
      )}
      {confirmJoin && (
        <ConfirmDialog
          title={s.editor.joinDropTitle}
          body={s.editor.joinDropBody}
          confirmLabel={s.editor.joinDropConfirm}
          cancelLabel={s.common.cancel}
          danger
          onCancel={() => setConfirmJoin(null)}
          onConfirm={() => {
            const meaningId = confirmJoin;
            setConfirmJoin(null);
            join(meaningId);
          }}
        />
      )}
    </div>
  );
}

/**
 * One meaning of the term (PRD §7): per language its gloss and its terms (translations, or
 * exact synonyms in the term's own language) as chips; the own-language row also holds this term's
 * hints and other synonyms in this meaning.
 */
function MeaningBox({
  term,
  termText,
  meaning,
  index,
  languages,
  view,
  onCard,
  run,
  flash = 0,
  open,
  onToggle,
  warnings,
  unsaved,
}: {
  term: AdminTerm;
  /** The term's text as typed, unsaved too: the hints bold it (D-175). */
  termText: string;
  meaning: AdminMeaning;
  index: number;
  languages: AdminLanguage[];
  /** The preview's card: only its fields are shown (D-153). */
  view: EditorView;
  /** On the preview's card (D-154): until then, only what can put it there shows. */
  onCard: boolean;
  run: Run;
  /** Goes up each time this meaning should scroll into view and flash (a new one saved, D-147). */
  flash?: number;
  /** Collapsible (D-150): open or closed, its warnings, and edits in it not saved yet. */
  open: boolean;
  onToggle: () => void;
  warnings: number;
  unsaved: boolean;
}) {
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (flash > 0) flashBox(box.current);
  }, [flash]);
  const count = term.meanings.length;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [guard, setGuard] = useState<{
    text: string;
    lang: string;
    meanings: GuardMeaning[];
  } | null>(null);
  const ordered = rowsInOrder(term.lang, languages, view);
  const n = index + 1;

  const move = (delta: number) =>
    run((t) => {
      const ids = t.meanings.map((m) => m.meaningId);
      const at = ids.indexOf(meaning.meaningId);
      const to = at + delta;
      if (at < 0 || to < 0 || to >= ids.length) return Promise.resolve(t);
      [ids[at], ids[to]] = [ids[to] as string, ids[at] as string];
      return adminApi.orderMeanings(t.termId, ids);
    });

  const addTerm = (lang: string, text: string) =>
    run(async () => {
      const res = await adminApi.addMeaningTerm(meaning.meaningId, { lang, text });
      if (res.created) toast.show({ message: s.editor.termCreated(text) });
      return res;
    });

  /** Before adding a term to an empty meaning: does it already have meanings? (the guard) */
  async function tryAdd(lang: string, text: string): Promise<boolean> {
    if (meaning.terms.length === 0) {
      const found = await adminApi.lookup(lang, text).catch(() => null);
      const meanings = found?.term?.meanings.filter((m) => m.meaningId !== meaning.meaningId) ?? [];
      if (found?.term && meanings.length > 0) {
        setGuard({ text, lang, meanings });
        return true;
      }
    }
    return addTerm(lang, text);
  }

  return (
    <div ref={box} className="rounded-[14px]" data-testid={`meaning-${n}`}>
      <CollapsibleSection
        title={s.editor.meaning(n)}
        level={3}
        summary={meaningSummary(term, meaning, languages, view, onCard)}
        open={open}
        onToggle={onToggle}
        warnings={warnings}
        unsaved={unsaved}
        // Edits here change the card of every term on it (its chips link to them, D-151).
        titleHint={meaning.terms.length > 0 ? s.editor.alsoUsedByHelp : undefined}
        beside={
          meaning.terms.some((t) => termShown(t.lang, view, onCard)) ? (
            <MeaningLinks
              term={term}
              meaning={meaning}
              n={n}
              languages={languages}
              view={view}
              onCard={onCard}
            />
          ) : undefined
        }
        actions={
          // Reordering works closed too, next to the summaries (D-150).
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={ghostButton}
              disabled={index === 0}
              aria-label={s.editor.moveUp(n)}
              onClick={() => void move(-1)}
            >
              ↑
            </button>
            <button
              type="button"
              className={ghostButton}
              disabled={index === count - 1}
              aria-label={s.editor.moveDown(n)}
              onClick={() => void move(1)}
            >
              ↓
            </button>
          </div>
        }
      >
        <div className="mb-4">
          <IdBadge id={meaning.meaningId} />
        </div>
        <div className={languageRows}>
          {ordered.map((l) => {
            const isOwn = l.code === term.lang;
            const terms = meaning.terms.filter((t) => t.lang === l.code);
            const kind = isOwn ? s.editor.synonyms : s.editor.translations;
            // Another language: its translations first, then its gloss (D-155); the term's own
            // language keeps its gloss first (the gloss card needs it).
            const gloss = (
              <div hidden={!glossShown(l.code, view)}>
                <p className="text-sm text-muted">{s.editor.gloss}</p>
                <GlossField
                  value={meaning.glosses[l.code] ?? null}
                  lang={l.code}
                  dir={l.dir}
                  languageName={l.name}
                  previewKey={`gloss:${meaning.meaningId}:${l.code}`}
                  onSave={(next) =>
                    // The meaning's version as it is now (an Undo comes after the delete's save).
                    run((t) =>
                      adminApi.patchMeaning(meaning.meaningId, {
                        version:
                          t.meanings.find((m) => m.meaningId === meaning.meaningId)?.version ??
                          meaning.version,
                        glosses: { [l.code]: next },
                      }),
                    )
                  }
                />
              </div>
            );
            return (
              // Rows and glosses the chosen card doesn't show are hidden, not removed: what is
              // typed in them stays (D-153).
              <div key={l.code} hidden={!rowShown(l.code, view, onCard)} className={languageRow}>
                <p className="font-medium">
                  {l.name}{' '}
                  {!l.isActive && (
                    <span className="text-xs text-dontknow">{s.editor.inactiveShort}</span>
                  )}
                </p>
                <div className="flex min-w-0 flex-col gap-3">
                  {isOwn && gloss}
                  <div hidden={!termShown(l.code, view, onCard)}>
                    <p className="mb-1 text-sm text-muted">{kind}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {isOwn && (
                        <span className="rounded-full border border-accent px-3 py-1 text-sm text-accent">
                          <bdi lang={term.lang}>{term.text}</bdi>
                        </span>
                      )}
                      {terms.map((t) => (
                        <span
                          key={t.termId}
                          title={t.isCard ? t.termId : `${s.editor.termCardNo}\n${t.termId}`}
                          className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm ${t.isCard ? 'border-border' : 'border-dashed border-border text-muted'}`}
                        >
                          <TermLink
                            from={term}
                            termId={t.termId}
                            label={s.editor.openTerm(t.text)}
                            className="hover:text-accent"
                          >
                            <bdi lang={t.lang} dir={l.dir}>
                              {t.text}
                            </bdi>{' '}
                            <span aria-hidden="true">↗</span>
                          </TermLink>
                          {!t.isCard && <span className="sr-only">{s.editor.termCardNo}</span>}
                          {t.awaitingApproval && <Badge tone="hint">{s.terms.awaitingBadge}</Badge>}
                          <button
                            type="button"
                            aria-label={s.editor.unlinkTerm(t.text)}
                            className="ms-1 rounded px-1 text-muted hover:text-dontknow"
                            onClick={() =>
                              void run(() =>
                                adminApi.removeMeaningTerm(meaning.meaningId, t.termId),
                              )
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))}
                      <TermPicker
                        lang={l.code}
                        dir={l.dir}
                        label={s.editor.addTermLabel(kind, l.name)}
                        exclude={[...terms.map((t) => t.text), ...(isOwn ? [term.text] : [])]}
                        disabled={terms.length >= TERM_LIMITS.termsPerLanguageMax}
                        previewKey={`terms:${meaning.meaningId}:${l.code}`}
                        onAdd={(text) => tryAdd(l.code, text)}
                      />
                    </div>
                  </div>
                  {!isOwn && gloss}
                  {isOwn && (
                    <div hidden={!listsShown(onCard)} className="flex flex-col gap-3">
                      <ListEditor
                        label={s.editor.otherSynonyms}
                        entries={meaning.otherSynonyms}
                        lang={l.code}
                        dir={l.dir}
                        maxEntries={TERM_LIMITS.otherSynonyms.maxEntries}
                        maxLength={TERM_LIMITS.otherSynonyms.entryMax}
                        previewKey={`otherSynonyms:${meaning.meaningId}`}
                        onSave={(otherSynonyms) =>
                          run((t) =>
                            adminApi.patchTermMeaning(t.termId, meaning.meaningId, {
                              version: t.version,
                              otherSynonyms,
                            }),
                          )
                        }
                      />
                      <ListEditor
                        label={s.editor.hints}
                        fieldHelp={s.editor.hintsHelp}
                        validate={emphasisIssue}
                        emphasisTerm={termText}
                        entries={meaning.hints}
                        lang={l.code}
                        dir={l.dir}
                        maxEntries={TERM_LIMITS.hints.maxEntries}
                        maxLength={TERM_LIMITS.hints.entryMax}
                        previewKey={`hints:${meaning.meaningId}`}
                        onSave={(hints) =>
                          run((t) =>
                            adminApi.patchTermMeaning(t.termId, meaning.meaningId, {
                              version: t.version,
                              hints,
                            }),
                          )
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {/* Inside the section, so it isn't clicked by mistake in the closed row (D-150). */}
        <div className="mt-4 border-t border-border pt-4">
          <button type="button" className={ghostButton} onClick={() => setConfirmRemove(true)}>
            {s.editor.removeMeaning}
          </button>
        </div>
      </CollapsibleSection>

      {confirmRemove && (
        <ConfirmDialog
          title={s.editor.removeMeaningTitle(n)}
          body={s.editor.removeMeaningBody}
          confirmLabel={s.editor.removeMeaning}
          cancelLabel={s.common.cancel}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false);
            void run((t) => adminApi.removeMeaning(t.termId, meaning.meaningId));
          }}
        />
      )}
      {guard && (
        <MeaningGuard
          text={guard.text}
          meanings={guard.meanings}
          onCancel={() => setGuard(null)}
          onNew={() => {
            const { lang, text } = guard;
            setGuard(null);
            void addTerm(lang, text);
          }}
          onJoin={(meaningId) => {
            setGuard(null);
            // Join the existing meaning, and drop this empty one (no term uses it any more).
            void run(async (t) => {
              await adminApi.addMeaning(t.termId, meaningId);
              const result = await adminApi.removeMeaning(t.termId, meaning.meaningId);
              toast.show({ message: s.editor.guardJoined });
              return result;
            });
          }}
        />
      )}
    </div>
  );
}

/** Literally (word for word) per language, and "Same as the translation" (D-133). */
type LiteralDraft = { literal: Record<string, string[]>; same: string[] };
const literalDraftOf = (term: AdminTerm): LiteralDraft => ({
  literal: Object.fromEntries(Object.entries(term.literal).map(([k, v]) => [k, [...v]])),
  same: [...term.literalSameAsTranslation].sort(),
});
/** What the draft would save: a language marked "same" keeps no literal entries (the rule). */
const literalPatchOf = (d: LiteralDraft) => ({
  literal: Object.fromEntries(
    Object.entries(d.literal).filter(([k, v]) => v.length > 0 && !d.same.includes(k)),
  ),
  literalSameAsTranslation: [...d.same].sort(),
});

/**
 * "Literally" (FR-A13): a draft until Save. Ticking "Same as the translation" or editing the entries
 * changes only the screen; the entries of a ticked language stay in the draft, so unticking brings
 * them back. Save writes it all in one change; Cancel returns to what is saved (D-140).
 */
function LiteralSection({
  term,
  languages,
  view,
  run,
  open,
  onToggle,
  warnings,
}: {
  term: AdminTerm;
  languages: AdminLanguage[];
  /** The preview's card: only its language's list is shown (D-153). */
  view: EditorView;
  run: Run;
  /** Collapsible (D-150). */
  open: boolean;
  onToggle: () => void;
  warnings: number;
}) {
  const others = languages.filter((l) => l.code !== term.lang);
  const translationsIn = (code: string) =>
    term.meanings.reduce((n, m) => n + m.terms.filter((t) => t.lang === code).length, 0);
  const savedDraft = literalDraftOf(term);
  const savedKey = JSON.stringify(literalPatchOf(savedDraft));
  const [draft, setDraft] = useState<LiteralDraft>(savedDraft);
  const [base, setBase] = useState(savedKey);
  const [busy, setBusy] = useState(false);
  // The saved values changed (this Save, or another tab): follow them unless there are unsaved edits.
  const dirty = JSON.stringify(literalPatchOf(draft)) !== base;
  if (savedKey !== base && !dirty) {
    setBase(savedKey);
    setDraft(savedDraft);
  }
  const changed = JSON.stringify(literalPatchOf(draft)) !== savedKey;
  useReportDraft('literal', changed ? literalPatchOf(draft) : undefined);

  const save = async () => {
    setBusy(true);
    const patch = literalPatchOf(draft);
    const ok = await run((t) => adminApi.patchTerm(t.termId, { version: t.version, ...patch }));
    setBusy(false);
    if (ok) setBase(JSON.stringify(patch));
  };
  const cancel = () => {
    setDraft(savedDraft);
    setBase(savedKey);
  };

  return (
    <CollapsibleSection
      title={s.editor.literal}
      summary={literalSummary(term, languages, view)}
      open={open}
      onToggle={onToggle}
      warnings={warnings}
      unsaved={changed}
      testId="section-literal"
    >
      <p className="text-sm text-muted">{s.editor.literalHelp}</p>
      {/* Unlike the rest of the editor, this section saves only with its Save button (D-140). */}
      <p className="mb-4 text-sm text-muted" data-testid="literal-draft-note">
        {/* "Save" stands out: bold and white (the same ** marks as hints, D-143). */}
        {parseEmphasis(s.editor.literalDraftNote).map((part, i) =>
          part.bold ? (
            <strong key={i} className="font-semibold text-text">
              {part.text}
            </strong>
          ) : (
            part.text
          ),
        )}
      </p>
      <div className="flex flex-col gap-5">
        {others.map((l) => {
          const same = draft.same.includes(l.code);
          const canSame = translationsIn(l.code) === 1;
          const control = (
            <label
              className={`flex min-h-11 items-center gap-2 text-sm ${!same && !canSame ? 'opacity-50' : ''}`}
            >
              <input
                type="checkbox"
                checked={same}
                disabled={busy || (!same && !canSame)}
                aria-describedby={`same-help-${l.code}`}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    same: e.target.checked
                      ? [...d.same, l.code].sort()
                      : d.same.filter((c) => c !== l.code),
                  }))
                }
                className="h-5 w-5 accent-[var(--accent)]"
              />
              {s.editor.literalSameAsTranslation}
              <span id={`same-help-${l.code}`} className="sr-only">
                {s.editor.literalSameAsTranslationHelp}
              </span>
            </label>
          );
          return (
            // Another language's list is hidden, not removed: its draft stays (D-153).
            <div key={l.code} hidden={!literalLanguageShown(l.code, view)}>
              <ListEditor
                label={`${s.editor.literal} · ${l.name}`}
                help={canSame || same ? undefined : s.editor.literalSameAsTranslationHelp}
                control={control}
                {...(same
                  ? {
                      replacement: <p className="text-sm text-muted">{s.editor.literalSameNote}</p>,
                    }
                  : {})}
                entries={draft.literal[l.code] ?? []}
                lang={l.code}
                dir={l.dir}
                maxEntries={TERM_LIMITS.literal.maxEntries}
                maxLength={TERM_LIMITS.literal.entryMax}
                previewKey={`literal:${l.code}`}
                addLabel={s.editor.addToDraft}
                onSave={(next) => {
                  setDraft((d) => ({ ...d, literal: { ...d.literal, [l.code]: next } }));
                  return Promise.resolve(true);
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!changed || busy}
          className="min-h-11 rounded-[10px] bg-accent px-4 font-semibold text-white disabled:opacity-40"
        >
          {busy ? s.common.saving : s.common.save}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={!changed || busy}
          className="min-h-11 rounded-[10px] border border-border px-4 disabled:opacity-40"
        >
          {s.common.cancel}
        </button>
        {changed && !busy && (
          <span role="status" className="text-sm text-hint">
            {s.editor.literalUnsaved}
          </span>
        )}
      </div>
    </CollapsibleSection>
  );
}

/** Above this many answer languages, the picker is a dropdown instead of buttons. */
const PICKER_BUTTONS_MAX = 6;

/**
 * "Show the answer in", in the term header (D-153): the other languages (translation cards) then
 * the term's own (gloss card), each marked ready or not; inactive languages are listed and marked
 * (D-027). It picks the preview's card, and the editor shows only the fields of that card.
 */
function AnswerLanguagePicker({
  options,
  target,
  ready,
  onChoose,
}: {
  options: AdminLanguage[];
  target: AdminLanguage;
  ready: (code: string) => boolean;
  onChoose: (code: string) => void;
}) {
  const pickerId = useId();
  const mark = (code: string) => (ready(code) ? '✓' : '✗');
  const status = (l: AdminLanguage) =>
    [
      ready(l.code) ? s.editor.previewReady : s.editor.previewNotReady,
      ...(l.isActive ? [] : [s.editor.previewInactive]),
    ].join(', ');
  const label = (l: AdminLanguage) =>
    l.isActive ? l.name : `${l.name} (${s.editor.previewInactive})`;
  return (
    <div
      data-editor-pinned
      className="page-bg sticky top-0 z-20 -my-3 md:top-[var(--admin-top,0px)] flex flex-wrap items-center gap-x-3 gap-y-2 py-3 xl:static xl:my-0 xl:py-0"
    >
      {options.length > PICKER_BUTTONS_MAX ? (
        <>
          <label htmlFor={pickerId} className="text-sm text-muted">
            {s.editor.previewAnswerIn}
          </label>
          <select
            id={pickerId}
            value={target.code}
            onChange={(e) => onChoose(e.target.value)}
            className={`${inputClass} w-auto`}
          >
            {options.map((l) => (
              <option key={l.code} value={l.code}>
                {`${label(l)} ${mark(l.code)}`}
              </option>
            ))}
          </select>
        </>
      ) : (
        <div
          role="group"
          aria-label={s.editor.previewAnswerIn}
          className="flex flex-wrap items-center gap-2"
        >
          <span aria-hidden="true" className="me-1 text-sm text-muted">
            {s.editor.previewAnswerIn}
          </span>
          {options.map((l) => {
            const on = l.code === target.code;
            return (
              <button
                key={l.code}
                type="button"
                aria-pressed={on}
                aria-label={`${l.name}, ${status(l)}`}
                onClick={() => onChoose(l.code)}
                className={`min-h-10 rounded-full border px-3 text-sm ${on ? 'border-accent bg-accent-strong text-[var(--on-color)]' : 'border-border text-muted hover:text-text'} ${l.isActive ? '' : 'border-dashed'}`}
              >
                {l.name}
                {!l.isActive && (
                  // Red, unlike the yellow headings; plain on the chosen chip, for contrast.
                  <span className={on ? '' : 'text-dontknow'}> ({s.editor.previewInactive})</span>
                )}{' '}
                <span
                  aria-hidden="true"
                  className={on ? '' : ready(l.code) ? 'text-know' : 'text-dontknow'}
                >
                  {mark(l.code)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * "Preview as learner" (FR-A12, D-141): the card into the answer language chosen in the header,
 * both sides at once, as on a phone. Unsaved edits show as you type, with a note.
 */
function Preview({
  term,
  languages,
  data,
  target,
  ready,
  unsaved,
  play,
}: {
  term: AdminTerm;
  languages: AdminLanguage[];
  /** The term with its unsaved edits (previewTermData). */
  data: ReturnType<typeof previewTermData>;
  target: AdminLanguage;
  ready: boolean;
  unsaved: boolean;
  /** Card, Sample set and the topics' names, from the term box (unsaved edits included). */
  play: { isCard: boolean; inSampleSet: boolean; topicNames: string[] };
}) {
  const own = languages.find((l) => l.code === term.lang);
  const isGloss = target.code === term.lang;
  const card: CardView | null = ready
    ? {
        ...buildCard(data, target.code),
        direction: {
          langSource: term.lang,
          langTarget: target.code,
          sourceDir: own?.dir ?? 'ltr',
          targetDir: target.dir,
        },
      }
    : null;

  return (
    <section aria-label={s.editor.preview} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold text-hint">{s.editor.preview}</h2>
        {/* Who plays it (D-151): the fields that don't change how the card looks, as typed. */}
        <p className="text-sm text-muted" data-testid="preview-play">
          {s.editor.playInPractices}{' '}
          <span className={play.isCard ? 'text-text' : 'text-hint'}>
            {play.isCard ? s.editor.playYes : s.editor.playNoCard}
          </span>
          {' · '}
          {s.editor.playGuests}{' '}
          <span className="text-text">{play.inSampleSet ? s.editor.playYes : s.editor.playNo}</span>
          {' · '}
          {s.editor.playTopics}{' '}
          <span className="text-text">
            {play.topicNames.length > 0 ? play.topicNames.join(', ') : s.editor.playNoTopics}
          </span>
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="font-semibold text-hint">
          {own?.name ?? term.lang} → {target.name} ·{' '}
          {isGloss ? s.editor.previewGloss : s.editor.previewTranslation}
        </h3>
        {/* A ready card speaks for itself; one that isn't says what to add. */}
        {!ready && (
          <p className="text-sm text-muted">
            {isGloss
              ? s.editor.previewMissingGloss
              : s.editor.previewMissingTranslation(target.name)}
          </p>
        )}
        {!target.isActive && (
          <p className="text-sm text-dontknow">{s.editor.previewInactiveNote(target.name)}</p>
        )}
      </div>
      {/* The note's room is always kept (an invisible copy), so the cards don't move when it comes
          and goes; the live region gets the text when there are unsaved changes. */}
      <div className="grid text-sm">
        <p aria-hidden="true" className="invisible col-start-1 row-start-1">
          {s.editor.previewUnsaved}
        </p>
        <p
          role="status"
          className="col-start-1 row-start-1 text-dontknow"
          data-testid="preview-unsaved"
        >
          {/* Its own element, so the blink starts again each time the note appears. */}
          {unsaved ? <span className="preview-unsaved">{s.editor.previewUnsaved}</span> : ''}
        </p>
      </div>
      {card && (
        // The card labels as they are saved now, inactive languages included (D-229).
        <CardLabelsProvider languages={languages}>
          <PreviewSides key={target.code} card={card} />
        </CardLabelsProvider>
      )}
    </section>
  );
}

/** Side by side when both sides fit at least at this scale; otherwise one above the other. */
const SIDE_BY_SIDE_MIN_SCALE = 0.6;
const SIDES_GAP = 16;
/** More than a scrollbar's width (about 17 px on Windows): see PreviewSides. */
const GROW_SLACK_PX = 24;
/** How long both frames show the card's start (front, hints covered) before the reveal. */
const REVEAL_DELAY_MS = 350;

/**
 * The card's front and back, both drawn at once (D-141), each in a phone-sized frame exactly as in
 * a practice, scaled to the column: side by side when there is room, else one above the other.
 * Both start as a new card does; then, together, the back frame flips to the back and the front's
 * cover dissolves, so everything on the card is visible and each frame shows which side it is. It
 * plays once per answer language; edits change the card without replaying it.
 */
function PreviewSides({ card }: { card: CardView }) {
  const [width, setWidth] = useState(0);
  const box = useCallback((el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Shrink at once; grow only by more than a scrollbar's width. Otherwise a scrollbar that
    // comes when the cards grow and goes when they shrink makes them shake (D-141).
    const observer = new ResizeObserver(() =>
      setWidth((prev) => {
        const next = el.clientWidth;
        return prev === 0 || next < prev || next > prev + GROW_SLACK_PX ? next : prev;
      }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pairScale = (width - SIDES_GAP) / (2 * PHONE_CARD_WIDTH);
  const sideBySide = width === 0 || pairScale >= SIDE_BY_SIDE_MIN_SCALE;
  const scale = width === 0 ? 1 : Math.min(1, sideBySide ? pairScale : width / PHONE_CARD_WIDTH);
  const noop = () => undefined;
  // Both frames drawn and styled, then a moment later the reveal; the front's hints can then be
  // covered and uncovered again with a tap, as in a practice.
  const [ready, setReady] = useState<ReadonlySet<CardSide>>(new Set());
  const [revealed, setRevealed] = useState(false);
  const [hintsOpen, setHintsOpen] = useState(false);
  useEffect(() => {
    if (revealed || ready.size < 2) return;
    const id = window.setTimeout(() => {
      setRevealed(true);
      setHintsOpen(true);
    }, REVEAL_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [ready, revealed]);
  return (
    <div ref={box} className={`flex gap-4 ${sideBySide ? 'flex-row items-start' : 'flex-col'}`}>
      {(['front', 'back'] as const).map((side) => (
        <figure key={side} className="m-0 flex flex-col gap-1.5">
          <figcaption className="text-sm font-semibold text-hint">
            {side === 'front' ? s.editor.previewFront : s.editor.previewBack}
          </figcaption>
          <PhoneFrame
            title={side === 'front' ? s.editor.previewFront : s.editor.previewBack}
            scale={scale}
            onReady={() => setReady((r) => new Set(r).add(side))}
          >
            <div
              className="preview-side relative flex flex-col"
              style={{ height: PHONE_CARD_HEIGHT }}
              data-testid={`preview-${side}`}
            >
              {side === 'front' ? (
                <FlipCard
                  card={card}
                  side="front"
                  hintsShown={hintsOpen}
                  onToggleHints={() => setHintsOpen((open) => !open)}
                  coverLearned
                  onFlip={noop}
                />
              ) : (
                <FlipCard
                  card={card}
                  side={revealed ? 'back' : 'front'}
                  hintsShown={false}
                  onFlip={noop}
                />
              )}
            </div>
          </PhoneFrame>
        </figure>
      ))}
    </div>
  );
}
