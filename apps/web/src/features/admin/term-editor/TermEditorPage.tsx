import type {
  AdminLanguage,
  AdminTerm,
  AdminTopicName,
  TermMeaningsBrief,
} from '@myvocab/contracts';
import { isPlayable, TERM_LIMITS } from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { useToast } from '../../../components/Toast';
import { ApiError } from '../../../lib/api';
import { adminStrings as s } from '../../../strings-admin';
import {
  adminApi,
  CARD_FLAGS_QUERY,
  errorMessage,
  fieldErrors,
  sameLettersTerms,
} from '../admin-api';
import {
  isStale,
  OpenTermFromPractice,
  TermPage,
  useLeaveGuard,
  useUnloadGuard,
} from '../editor-shared';
import { literalShown } from '../editor-view';
import { MeaningGuard } from '../term-parts';
import { ghostButton } from '../ui';
import { useReorderAnimation } from '../useReorderAnimation';
import { CardPanel, placeOf } from './CardPanel';
import { LanguageSwitch } from './LanguageSwitch';
import { Row } from './fields';
import { MeaningCard, type MeaningAbout } from './MeaningCard';
import { SaveBar, TermHeader } from './TermHeader';
import { TextList } from './TextList';
import {
  changesOf,
  draftOf,
  isBlank,
  joinedMeaning,
  keysOnCard,
  losesLists,
  moved,
  newMeaning,
  sameText,
  termDataOf,
  type DraftMeaning,
  type DraftTerm,
  type TermDraft,
} from './term-draft';

/**
 * `/admin/terms/:id`: the term editor (D-242). Everything about the term is open and edited in
 * place on the left; its card, front and back, is on the right and follows every key. Nothing is
 * stored until the page's one Save, which saves all of it or none.
 */
export function TermEditorPage() {
  return (
    <TermPage>
      {(term, languages, topics) => (
        <Editor key={term.termId} term={term} languages={languages} topics={topics} />
      )}
    </TermPage>
  );
}

/**
 * The editor inside a practice (D-281): "Fix this card" shows only that card's fields, in its
 * direction, with Discard and Save; no tabs, topics, preview, links or ⋯. The practice asks before
 * it closes with unsaved changes, so the page's leave guard (one per router) stays the practice's.
 */
export type CardFix = {
  langTarget: string;
  /** After each Save: the term as saved. */
  onSaved: (term: AdminTerm) => void;
  /** How many changes aren't saved, whenever it changes. */
  onUnsaved: (count: number) => void;
  /** A link to a term's editor: the practice keeps its place and the editor leads back to it. */
  openTerm: (path: string) => void;
};

/** Why the last Save didn't go through. */
type Problem = {
  message: string;
  stale?: boolean;
  duplicateOf?: string;
  /** The terms with the same letters a refusal names (D-269). */
  sameLetters?: { termId: string; text: string }[];
};

/** "Is it one of these?": a term with meanings, typed into a meaning that has no terms yet. */
type Guard = { key: string; lang: string; text: string; found: TermMeaningsBrief };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function Editor({
  term,
  languages,
  topics,
  card,
}: {
  term: AdminTerm;
  languages: AdminLanguage[];
  topics: AdminTopicName[];
  card?: CardFix;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // `base`: the term as loaded, which the draft is compared with and saved on top of.
  const [base, setBase] = useState(term);
  const [draft, setDraft] = useState(() => draftOf(term));
  const changes = useMemo(() => changesOf(draft, base), [draft, base]);
  const unsaved = changes.count;
  const [saving, setSaving] = useState(false);
  // Said in the save bar until the next edit: a pop-up would cover Save and ⋯.
  const [justSaved, setJustSaved] = useState(false);
  const [justApproved, setJustApproved] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // A newer copy came from the server (another page, coming back to this tab): shown, unless
  // something here is unsaved; then Save says the term was changed elsewhere.
  const [seen, setSeen] = useState(term);
  if (term !== seen) {
    setSeen(term);
    if (unsaved === 0 && !same(term, base)) {
      const blank = draft.meanings.filter((m) => isBlank(m, term.lang));
      const next = draftOf(term);
      setBase(term);
      setDraft({ ...next, meanings: [...next.meanings, ...blank] });
    }
  }

  const [guard, setGuard] = useState<Guard | null>(null);
  const [confirmJoin, setConfirmJoin] = useState<(Guard & { meaningId: string }) | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState<{ key: string; term: DraftTerm } | null>(null);
  const dialogOpen = guard || confirmJoin || confirmRemove || confirmTrash || confirmUnlink;
  const trashed = useRef(false);
  useUnloadGuard(unsaved > 0);
  const onUnsaved = card?.onUnsaved;
  useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);

  // Every edit goes through here. While saving, the page waits: what is typed then would be lost.
  const edit = (change: (d: TermDraft) => TermDraft) => {
    if (saving) return;
    setDraft(change);
    setJustSaved(false);
    setJustApproved(false);
    setProblem((p) => (p?.stale ? p : null));
  };
  const editMeaning = (key: string, change: (m: DraftMeaning) => DraftMeaning) =>
    edit((d) => ({ ...d, meanings: d.meanings.map((m) => (m.key === key ? change(m) : m)) }));
  const unlink = (key: string, t: DraftTerm) =>
    editMeaning(key, (m) => ({ ...m, terms: m.terms.filter((x) => x !== t) }));

  // The cards, and the one the language switch shows (D-293): it opens on the first ready translation.
  const own = languages.find((l) => l.code === term.lang)!;
  const options = [...languages.filter((l) => l !== own), own];
  const data = useMemo(() => termDataOf(draft, base), [draft, base]);
  // `?view=he`: opened on that card (a card to fix, D-281).
  const [params] = useSearchParams();
  const [chosen, setChosen] = useState(() => {
    if (card) return card.langTarget;
    const view = params.get('view');
    if (view && options.some((l) => l !== own && l.code === view)) return view;
    const translations = options.filter((l) => l !== own && term.playableTargets.includes(l.code));
    return (translations.find((l) => l.isActive) ?? translations[0] ?? options[0]!).code;
  });
  const target = languages.find((l) => l.code === chosen) ?? own;
  const ready = (code: string) => isPlayable(data, code);
  const onCard = keysOnCard(data, target.code);
  // A meaning not on the chosen card says what it is: from the first other translation card it is
  // on, in the switch's order. Once shown, the line stays while that language is chosen, also after
  // the meaning gets on the card, so the fields under it don't move as its first letter is typed
  // (D-273).
  const notOnCard = data.meanings.map((m) => m.meaningId).filter((k) => !onCard.includes(k));
  const [kept, setKept] = useState<{ lang: string; keys: string[] }>({ lang: '', keys: [] });
  const keptKeys = kept.lang === target.code ? kept.keys : [];
  if (kept.lang !== target.code || notOnCard.some((k) => !keptKeys.includes(k))) {
    setKept({ lang: target.code, keys: [...new Set([...keptKeys, ...notOnCard])] });
  }
  const aboutOf = (key: string): MeaningAbout | null => {
    const m = data.meanings.find((x) => x.meaningId === key);
    if (!m || !(notOnCard.includes(key) || keptKeys.includes(key))) return null;
    // Not the gloss card: its gloss is in the meaning's top part already (D-293).
    const card = options.find(
      (l) => l !== target && l !== own && keysOnCard(data, l.code).includes(key),
    );
    if (!card) return null;
    return {
      card: {
        lang: card,
        words: m.terms.filter((t) => t.lang === card.code).map((t) => t.text),
        gloss: m.glosses[card.code] ?? '',
      },
    };
  };

  // The field with the focus is outlined on the card; a click on the card goes to its field.
  const [field, setField] = useState<string | null>(null);
  const focusField = useCallback((name: string) => {
    const el = root.current?.querySelector<HTMLElement>(`[data-field="${name}"]`);
    const input = el?.matches('input')
      ? el
      : el?.querySelector<HTMLElement>('textarea, input:not([type="checkbox"])');
    if (!input) return;
    input.focus({ preventScroll: true });
    input.scrollIntoView?.({
      block: 'center',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, []);

  // Moving a meaning: both slide to their new places and the moved one glows (as on Topics).
  const order = draft.meanings.map((m) => m.key).join(',');
  const snapshot = useReorderAnimation(list, order);
  // After a change of the meanings, where the keyboard goes on from.
  const afterChange = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    afterChange.current?.();
    afterChange.current = null;
  }, [order]);

  const move = (key: string, delta: -1 | 1) => {
    const from = draft.meanings.findIndex((m) => m.key === key);
    snapshot(key);
    afterChange.current = () => {
      const [up, down] =
        list.current?.querySelectorAll<HTMLButtonElement>(
          `[data-id="${key}"] [data-tools] button`,
        ) ?? [];
      const [pressed, other] = delta < 0 ? [up, down] : [down, up];
      (pressed?.disabled ? other : pressed)?.focus({ preventScroll: true });
    };
    edit((d) => ({ ...d, meanings: moved(d.meanings, from, from + delta) }));
  };
  const remove = (key: string) =>
    edit((d) => ({ ...d, meanings: d.meanings.filter((m) => m.key !== key) }));
  const added = useRef(0);
  const addMeaning = () => {
    const key = `new-${(added.current += 1)}`;
    afterChange.current = () => focusField(`${key}:${target === own ? 'own-gloss' : 'terms'}`);
    edit((d) => ({ ...d, meanings: [...d.meanings, newMeaning(key)] }));
  };

  /** A term typed into this meaning may be one it should join instead. */
  const asksToJoin = (m: DraftMeaning) =>
    m.source.kind === 'new' || (m.source.kind === 'kept' && m.terms.length === 0);
  /** The found term with the meanings this term could join, if there are any. */
  const joinable = (found: TermMeaningsBrief | null) => {
    if (!found) return null;
    const taken = new Set([
      ...base.meanings.map((x) => x.meaningId),
      ...draft.meanings.flatMap((x) => (x.source.kind === 'new' ? [] : [x.source.meaningId])),
    ]);
    const meanings = found.meanings.filter((x) => !taken.has(x.meaningId));
    return meanings.length > 0 ? { ...found, meanings } : null;
  };
  const lookup = async (lang: string, text: string) =>
    (await adminApi.lookup(lang, text).catch(() => null))?.term ?? null;

  /** The term on the meaning, as a chip, and its box empty again. */
  const addChip = (key: string, lang: string, text: string, found: TermMeaningsBrief | null) =>
    editMeaning(key, (m) => {
      const typed = { ...m.typedTerms, [lang]: '' };
      const there = m.terms.some(
        (t) => t.lang === lang && (found ? t.termId === found.termId : sameText(t.text, text)),
      );
      if (there || found?.termId === term.termId) return { ...m, typedTerms: typed };
      return {
        ...m,
        typedTerms: typed,
        terms: [
          ...m.terms,
          {
            termId: found?.termId ?? null,
            lang,
            text: found?.text ?? text,
            isCard: found?.isCard ?? false,
            awaitingApproval: found?.awaitingApproval ?? false,
          },
        ],
      };
    });

  async function addTerm(key: string, lang: string, text: string): Promise<boolean> {
    const meaning = draft.meanings.find((m) => m.key === key);
    if (!meaning) return false;
    const found = await lookup(lang, text);
    const others = asksToJoin(meaning) ? joinable(found) : null;
    if (others) {
      setGuard({ key, lang, text, found: others });
      return false;
    }
    addChip(key, lang, text, found);
    return true;
  }

  const join = ({ key, found, meaningId }: Guard & { meaningId: string }) =>
    editMeaning(key, (m) => joinedMeaning(m, found, meaningId));

  /** Shows the term as the server has it now; the page's fields stay where they are. */
  const show = (saved: AdminTerm, keys: readonly string[]) => {
    queryClient.setQueryData(['admin', 'term', term.termId], saved);
    setBase(saved);
    setDraft(draftOf(saved, keys));
    setProblem(null);
    // The other terms on its meanings, and the lists, changed with it.
    void queryClient.invalidateQueries({
      predicate: ({ queryKey: [area, kind, id] }) =>
        area === 'admin' &&
        (kind === 'terms' ||
          kind === 'suggest' ||
          kind === 'cardFlags' ||
          (kind === 'term' && id !== term.termId)),
    });
  };

  async function save() {
    if (unsaved === 0 || saving || dialogOpen) return;
    setSaving(true);
    try {
      // Typed but not added: the same question as on Enter.
      for (const m of draft.meanings.filter(asksToJoin)) {
        for (const [lang, typed] of Object.entries(m.typedTerms)) {
          const text = typed.trim();
          const others = text ? joinable(await lookup(lang, text)) : null;
          if (others) {
            setGuard({ key: m.key, lang, text, found: others });
            return;
          }
        }
      }
      await queryClient.cancelQueries({ queryKey: ['admin', 'term', term.termId] });
      const saved = await adminApi.saveTerm(term.termId, changes.body);
      show(saved, changes.keys);
      setJustSaved(true);
      card?.onSaved(saved);
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setSaving(false);
    }
  }

  function problemOf(e: unknown): Problem {
    if (isStale(e)) return { message: s.editor.changedElsewhere, stale: true };
    const details = e instanceof ApiError ? (e.details as { termId?: string } | undefined) : null;
    const indexOf = (i: number) => draft.meanings.findIndex((m) => m.key === changes.keys[i]);
    const fields = Object.entries(fieldErrors(e)).map(([path, message]) => {
      const place = placeOf(path, languages, indexOf);
      return place ? `${place}: ${message}` : message;
    });
    const message = fields.length > 0 ? fields.join(' ') : errorMessage(e, s.common.genericError);
    return {
      message: `${s.editor.saveFailed} ${message}`,
      ...(details?.termId ? { duplicateOf: details.termId } : {}),
      sameLetters: sameLettersTerms(e),
    };
  }

  const loadSaved = () =>
    void adminApi.term(term.termId).then(
      (fresh) => show(fresh, []),
      (e: unknown) => toast.show({ message: errorMessage(e, s.common.genericError) }),
    );

  // Ctrl+S (⌘S) saves from any field; the browser's own "save page" never opens here.
  const saveNow = useRef(save);
  useEffect(() => {
    saveNow.current = save;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's')
        return;
      e.preventDefault();
      void saveNow.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Each term opens at its top (not the practice under "Fix this card").
  const inPage = !card;
  useEffect(() => {
    if (inPage && window.scrollY > 0) window.scrollTo({ top: 0 });
  }, [inPage]);
  // A link out of "Fix this card" opens a tab of its own: the practice stays as it is.
  const outward = card ? ({ target: '_blank', rel: 'noreferrer' } as const) : {};

  // Wide screens: the cards stay in view under the pinned header, whatever its height.
  const [headerHeight, setHeaderHeight] = useState(0);
  const header = useCallback((el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setHeaderHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const literalSame = draft.sameAsTranslation.includes(target.code);
  const translations = data.meanings.reduce(
    (n, m) => n + m.terms.filter((t) => t.lang === target.code).length,
    0,
  );
  const meaningToRemove = draft.meanings.findIndex((m) => m.key === confirmRemove);

  return (
    <OpenTermFromPractice.Provider value={card?.openTerm ?? null}>
      <div
        ref={root}
        style={{ '--editor-header': `${headerHeight}px` } as CSSProperties}
        onFocus={(e) =>
          setField(e.target.closest<HTMLElement>('[data-field]')?.dataset['field'] ?? null)
        }
        onBlur={() => setField(null)}
        // While saving the fields stay readable but take no input (see `edit`).
        aria-busy={saving}
      >
        <h1 className="sr-only">
          <bdi lang={term.lang}>{base.text}</bdi>
        </h1>
        {/* Narrower screens: only the save bar is pinned (the box steps aside, so it can be). */}
        <div
          ref={header}
          className={
            card
              ? 'contents'
              : 'page-bg contents xl:sticky xl:top-[var(--admin-top,0px)] xl:z-20 xl:block'
          }
        >
          <div
            className={
              card
                ? 'page-bg sticky top-0 z-20'
                : 'page-bg sticky top-0 z-20 -mx-4 px-4 md:top-[var(--admin-top,0px)] xl:static xl:mx-0 xl:px-0'
            }
          >
            <SaveBar
              term={base}
              compact={!!card}
              unsaved={unsaved}
              saving={saving}
              justSaved={justSaved}
              onSave={() => void save()}
              onDiscard={() => {
                setDraft(draftOf(base));
                setProblem((p) => (p?.stale ? p : null));
              }}
              onTrash={() => setConfirmTrash(true)}
            />
            {problem && (
              <div
                role="alert"
                className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-dontknow px-3 py-1.5 text-sm"
              >
                <span>{problem.message}</span>
                {problem.stale && (
                  <button type="button" className="min-h-9 text-accent" onClick={loadSaved}>
                    {s.editor.loadSaved}
                  </button>
                )}
                {problem.duplicateOf && (
                  <Link
                    to={`/admin/terms/${problem.duplicateOf}`}
                    className="text-accent"
                    {...outward}
                  >
                    {s.editor.duplicate}
                  </Link>
                )}
                {problem.sameLetters?.map((t) => (
                  <Link
                    key={t.termId}
                    to={`/admin/terms/${t.termId}`}
                    className="text-accent"
                    {...outward}
                  >
                    {s.editor.openTerm(t.text)}
                  </Link>
                ))}
              </div>
            )}
          </div>
          <TermHeader
            termId={term.termId}
            draft={draft}
            own={own}
            topics={topics}
            textOnly={!!card}
            approved={justApproved}
            onEdit={(change) => edit((d) => ({ ...d, ...change }))}
          />
          {!card && (
            <LanguageSwitch
              own={own}
              options={options}
              target={target}
              ready={ready}
              onChoose={setChosen}
            />
          )}
        </div>

        {term.awaitingApproval && !card && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-hint px-4 py-2.5">
            <p className="text-sm text-hint">{s.editor.awaiting}</p>
            <button
              type="button"
              className={ghostButton}
              disabled={unsaved > 0 || saving}
              title={unsaved > 0 ? s.editor.awaitingUnsaved : undefined}
              onClick={() => {
                setSaving(true);
                adminApi
                  .approveTerm(term.termId)
                  .then((saved) => {
                    show(
                      saved,
                      draft.meanings.map((m) => m.key),
                    );
                    setJustApproved(true);
                  })
                  .catch((e: unknown) =>
                    toast.show({ message: errorMessage(e, s.common.genericError) }),
                  )
                  .finally(() => setSaving(false));
              }}
            >
              {s.editor.approve}
            </button>
          </div>
        )}

        {!card && <FlagNotes termId={term.termId} own={own} />}

        <div
          className={`grid grid-cols-[minmax(0,1fr)] gap-6 ${card ? 'pt-2' : 'pt-5 xl:grid-cols-[minmax(0,1fr)_clamp(35rem,calc(50vw-10rem),40rem)] xl:items-start'}`}
        >
          <div ref={list} className="flex min-w-0 flex-col gap-3.5">
            {draft.meanings.length === 0 && (
              <p className="text-sm text-muted">{s.editor.noMeanings}</p>
            )}
            {draft.meanings.map((m, i) => (
              <MeaningCard
                key={m.key}
                from={base}
                termText={data.text || base.text}
                meaning={m}
                index={i}
                count={draft.meanings.length}
                own={own}
                target={target}
                about={aboutOf(m.key)}
                onEdit={(change) => editMeaning(m.key, change)}
                onAddTerm={(lang, text) => addTerm(m.key, lang, text)}
                onMove={(delta) => move(m.key, delta)}
                onRemove={() => (isBlank(m, term.lang) ? remove(m.key) : setConfirmRemove(m.key))}
                onRemoveTerm={(t) =>
                  losesLists(t) ? setConfirmUnlink({ key: m.key, term: t }) : unlink(m.key, t)
                }
                resolveLink={!card}
              />
            ))}
            <button
              type="button"
              disabled={draft.meanings.length >= TERM_LIMITS.meaningsMax}
              onClick={addMeaning}
              className="min-h-11 rounded-[10px] border border-dashed border-muted/60 text-muted enabled:hover:border-accent enabled:hover:text-text disabled:opacity-40"
            >
              + {s.editor.addMeaning}
            </button>
            {literalShown({ own: own.code, view: target.code }, ready(target.code)) && (
              <section
                aria-label={s.editor.literal}
                className="rounded-[10px] bg-surface px-4 py-2.5"
              >
                <Row field="literal" label={s.editor.literal} tip={s.editor.literalHelp}>
                  {literalSame ? (
                    <p className="px-2.5 py-1.5 text-muted">{s.editor.literalSameNote}</p>
                  ) : (
                    <TextList
                      label={s.editor.literal}
                      entries={draft.literal[target.code] ?? []}
                      onChange={(entries) =>
                        edit((d) => ({ ...d, literal: { ...d.literal, [target.code]: entries } }))
                      }
                      lang={target.code}
                      dir={target.dir}
                      placeholder={s.editor.literalPlaceholder}
                      max={TERM_LIMITS.literal.maxEntries}
                      maxLength={TERM_LIMITS.literal.entryMax}
                      typed={draft.typedLiteral[target.code] ?? ''}
                      onTyped={(text) =>
                        edit((d) => ({
                          ...d,
                          typedLiteral: { ...d.typedLiteral, [target.code]: text },
                        }))
                      }
                    />
                  )}
                  <label
                    title={s.editor.literalSameAsTranslationHelp}
                    className={`flex min-h-9 w-fit items-center gap-2 px-2.5 text-sm ${literalSame || translations === 1 ? 'cursor-pointer' : 'opacity-60'}`}
                  >
                    <input
                      type="checkbox"
                      checked={literalSame}
                      disabled={!literalSame && translations !== 1}
                      onChange={(e) =>
                        edit((d) => ({
                          ...d,
                          sameAsTranslation: e.target.checked
                            ? [...d.sameAsTranslation, target.code].sort()
                            : d.sameAsTranslation.filter((code) => code !== target.code),
                        }))
                      }
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    {s.editor.literalSameAsTranslation}
                  </label>
                </Row>
              </section>
            )}
          </div>

          {/* "Fix this card" has no preview: the practice's card is right under it. */}
          {!card && (
            <div
              // It scrolls on its own when the screen is low, so the keyboard can reach it too (axe:
              // scrollable-region-focusable).
              // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex
              tabIndex={0}
              className="rounded-md outline-offset-4 focus-visible:outline-2 focus-visible:outline-accent xl:sticky xl:top-[calc(var(--admin-top,0px)+var(--editor-header)+1.25rem)] xl:max-h-[calc(100dvh-var(--admin-top,0px)-var(--editor-header)-2rem)] xl:overflow-y-auto xl:overscroll-contain"
            >
              <CardPanel
                data={data.text ? data : { ...data, text: base.text }}
                languages={languages}
                own={own}
                target={target}
                field={field}
                onField={focusField}
              />
            </div>
          )}
        </div>

        {guard && (
          <MeaningGuard
            text={guard.text}
            meanings={guard.found.meanings}
            onCancel={() => setGuard(null)}
            onNew={() => {
              setGuard(null);
              addChip(guard.key, guard.lang, guard.text, guard.found);
            }}
            onJoin={(meaningId) => {
              setGuard(null);
              const m = draft.meanings.find((x) => x.key === guard.key)!;
              // What else is in the box gives way to the joined meaning's own: ask first.
              const rest = {
                ...m,
                source: { kind: 'new' } as const,
                hints: [],
                otherSynonyms: [],
                typedHint: '',
                typedOtherSynonym: '',
                typedTerms: {
                  ...m.typedTerms,
                  [guard.lang]: sameText(m.typedTerms[guard.lang] ?? '', guard.text)
                    ? ''
                    : (m.typedTerms[guard.lang] ?? ''),
                },
              };
              if (isBlank(rest, term.lang)) join({ ...guard, meaningId });
              else setConfirmJoin({ ...guard, meaningId });
            }}
          />
        )}
        {confirmJoin && (
          <ConfirmDialog
            title={s.editor.guardDropTitle}
            body={s.editor.guardDropBody}
            confirmLabel={s.editor.guardJoin}
            cancelLabel={s.common.cancel}
            onCancel={() => setConfirmJoin(null)}
            onConfirm={() => {
              setConfirmJoin(null);
              join(confirmJoin);
            }}
          />
        )}
        {meaningToRemove >= 0 && (
          <ConfirmDialog
            title={s.editor.removeMeaningTitle(meaningToRemove + 1)}
            body={s.editor.removeMeaningBodyOnSave}
            confirmLabel={s.editor.removeMeaning}
            cancelLabel={s.common.cancel}
            danger
            onCancel={() => setConfirmRemove(null)}
            onConfirm={() => {
              setConfirmRemove(null);
              remove(confirmRemove!);
            }}
          >
            {/* The term's own in it goes too (D-287). */}
            {losesLists(draft.meanings[meaningToRemove]!) && (
              <Loses
                lead={s.editor.removeMeaningLoses}
                lists={draft.meanings[meaningToRemove]!}
                lang={own}
              />
            )}
          </ConfirmDialog>
        )}
        {confirmUnlink && (
          <ConfirmDialog
            title={s.editor.unlinkTitle(confirmUnlink.term.text)}
            body={s.editor.unlinkBody}
            confirmLabel={s.editor.unlinkConfirm}
            cancelLabel={s.editor.keep}
            danger
            onCancel={() => setConfirmUnlink(null)}
            onConfirm={() => {
              setConfirmUnlink(null);
              unlink(confirmUnlink.key, confirmUnlink.term);
            }}
          >
            <Loses
              lists={confirmUnlink.term}
              lang={languages.find((l) => l.code === confirmUnlink.term.lang) ?? own}
            />
          </ConfirmDialog>
        )}
        {confirmTrash && (
          <ConfirmDialog
            title={s.editor.deleteTitle(base.text)}
            body={s.editor.deleteBody}
            confirmLabel={s.editor.deleteTerm}
            cancelLabel={s.common.cancel}
            danger
            onCancel={() => setConfirmTrash(false)}
            onConfirm={() => {
              adminApi
                .deleteTerm(term.termId)
                .then(() => {
                  void queryClient.invalidateQueries({ queryKey: ['admin'] });
                  toast.show({ message: s.editor.deleted });
                  trashed.current = true;
                  void navigate('/admin/terms');
                })
                .catch((e: unknown) => {
                  setConfirmTrash(false);
                  toast.show({ message: errorMessage(e, s.common.genericError) });
                });
            }}
          />
        )}
        {!card && <LeaveGuard active={unsaved > 0} skip={trashed} />}
      </div>
    </OpenTermFromPractice.Provider>
  );
}

/**
 * The term's cards flagged to fix (D-281), each with its note, at the top of the editor; "Fixed"
 * takes the flag away.
 */
function FlagNotes({ termId, own }: { termId: string; own: AdminLanguage }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const flags = useQuery({ queryKey: CARD_FLAGS_QUERY, queryFn: adminApi.cardFlags });
  const mine = flags.data?.cardFlags.filter((f) => f.termId === termId) ?? [];
  if (mine.length === 0) return null;
  const f = s.cardFix;
  return (
    <div className="mt-4 flex flex-col gap-2">
      {mine.map((flag) => (
        <div
          key={flag.langTarget}
          data-testid="flag-note"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[10px] border border-hint px-4 py-2"
        >
          <p className="min-w-0 text-sm break-words">
            <span className="font-semibold text-hint">{f.flaggedNote}</span>{' '}
            <span className="text-muted">{f.direction(own.code, flag.langTarget)} · </span>
            {flag.note ? (
              <span dir="auto">{flag.note}</span>
            ) : (
              <span className="text-muted">{f.noNote}</span>
            )}
          </p>
          <button
            type="button"
            className={ghostButton}
            onClick={() =>
              void adminApi
                .deleteCardFlag(termId, flag.langTarget)
                .then(() => queryClient.invalidateQueries({ queryKey: CARD_FLAGS_QUERY }))
                .catch((e: unknown) =>
                  toast.show({ message: errorMessage(e, s.common.genericError) }),
                )
            }
          >
            <span aria-hidden="true">✓ </span>
            {f.markFixed}
          </button>
        </div>
      ))}
    </div>
  );
}

/** Leaving the page with unsaved changes asks first (the page only: a router has one guard). */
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

/** The hints and other synonyms a removal deletes, in their language, under its question (D-287). */
function Loses({
  lead,
  lists,
  lang,
}: {
  lead?: string;
  lists: { hints?: readonly string[]; otherSynonyms?: readonly string[] };
  lang: AdminLanguage;
}) {
  const parts = [
    { label: s.editor.hints, entries: lists.hints ?? [] },
    { label: s.editor.otherSynonyms, entries: lists.otherSynonyms ?? [] },
  ].filter((p) => p.entries.length > 0);
  return (
    <div data-testid="loses" className="mt-3 flex flex-col gap-2 text-sm">
      {lead && <p className="text-muted">{lead}</p>}
      {parts.map((p) => (
        <div key={p.label}>
          <p className="font-medium">{p.label}</p>
          <ul lang={lang.code} dir={lang.dir} className="list-disc ps-5">
            {p.entries.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
