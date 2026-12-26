import { useRetryOnReturn } from '../../lib/retry-on-return';
import type { SavedCard, TermListFilter, TermListSort } from '@myvocab/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { ButtonText } from '../../components/ButtonText';
import { TrashIcon } from '../../components/Icons';
import { SignInPrompt } from '../../components/SignInPrompt';
import { api } from '../../lib/api';
import { failureText } from '../../lib/daily-limit';
import { playCue } from '../../lib/cues';
import { keptValue, useKeep, useKeptState } from '../../lib/kept-state';
import { useHome, useSession } from '../../lib/session';
import { readJson, writeJson } from '../../lib/storage';
import { dateLocale, languageName, strings, topicName } from '../../strings';
import { backText, type CardView } from '../practice/card-view';
import { FlipCard } from '../practice/FlipCard';
import { useProgress } from '../practice/ProgressProvider';
import { AfterDust } from '../removal/AfterDust';
import { StickyRow, type StickyRowHandle } from '../removal/StickyRow';
import { SwipeAway } from '../removal/SwipeAway';
import { UndoBar } from '../removal/UndoBar';
import { useDust } from '../removal/use-dust';
import { useRemovals } from '../removal/use-removals';
import { useSwipeAway } from '../removal/use-swipe-away';
import { useDebounced } from '../setup/useDebounced';
import { SavedCounter } from './SavedCounter';
import { Clearable } from '../../components/ClearableField';

/** "My saved cards" (FR-L84, `/saved`). */
export function SavedPage() {
  const session = useSession();
  const back = useBackFrom();
  return (
    <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12">
      {back && <BackLink text={strings.nav.backTo(back.label)} className="text-sm" />}
      {session.loading ? (
        <div className="h-64 animate-pulse rounded-[14px] bg-surface" aria-busy="true" />
      ) : session.user ? (
        <SavedList />
      ) : (
        <SignInPrompt />
      )}
    </main>
  );
}

type View = 'list' | 'cards';
/** The List / Cards choice, remembered in this browser. */
const VIEW_KEY = 'myvocab.savedView';

const rowKey = (c: { termId: string; langTarget: string }) => `${c.termId}:${c.langTarget}`;
const selectClass =
  'min-h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-base focus-visible:ring-2 focus-visible:ring-accent outline-none';

function SavedList() {
  const progress = useProgress();
  const removals = useRemovals<SavedCard>({
    keyOf: rowKey,
    send: (rows, keepalive) =>
      Promise.all(rows.map((m) => api.removeSaved(m.termId, m.langTarget, keepalive))),
    queryKey: ['saved'],
    failed: strings.saved.removeFailed,
  });
  const home = useHome();
  const ids = { search: useId(), direction: useId(), topic: useId(), sort: useId() };
  const [search, setSearch] = useKeptState('saved.search', '');
  const [direction, setDirection] = useKeptState('saved.direction', '');
  const [topicId, setTopicId] = useKeptState('saved.topicId', '');
  const [sort, setSort] = useKeptState<TermListSort>('saved.sort', 'newest');
  const [view, setView] = useState<View>(
    () => readJson('local', VIEW_KEY, (v): v is View => v === 'list' || v === 'cards') ?? 'list',
  );
  useEffect(() => writeJson('local', VIEW_KEY, view), [view]);
  const row = useRef<StickyRowHandle>(null);
  const [swiped, setSwiped] = useState(false); // how the last card was removed
  const showView = (v: View) => {
    if (v === view) return;
    // The views differ a lot in height: scrolled down, the new one starts from its first card.
    const stuck = row.current?.isStuck();
    flushSync(() => setView(v));
    if (stuck) row.current?.toStart();
  };
  const q = useDebounced(search.trim(), 300);

  const filter: TermListFilter = useMemo(() => {
    const [lang, langTarget] = direction ? direction.split(':') : [];
    return {
      ...(q ? { q } : {}),
      ...(lang && langTarget ? { lang, langTarget } : {}),
      ...(topicId ? { topicId: Number(topicId) } : {}),
    };
  }, [q, direction, topicId]);
  const hasFilters = Object.keys(filter).length > 0;

  // Saves of a practice not sent yet would be missing from the list: send them first.
  useEffect(() => {
    void progress?.send();
  }, [progress]);

  const list = useInfiniteQuery({
    queryKey: ['saved', filter, sort],
    queryFn: ({ pageParam }) =>
      api.savedList({ ...filter, sort, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  // No refresh in an app on the home screen: back in the app or back online, a failed list tries again.
  useRetryOnReturn(list.isError, () => void list.refetch());
  const loaded = list.data?.pages.flatMap((p) => p.cards) ?? [];
  // A removed card turns to dust and takes no room, but stays here, hidden, while Undo can bring it
  // back to its place (D-234). Removing works while saving is paused (FR-L81).
  const cards = loaded.filter((c) => removals.stateOf(c) !== 'sent');
  const shown = cards.filter((c) => removals.stateOf(c) !== 'removed').length;
  const total = (list.data?.pages[0]?.total ?? 0) - (loaded.length - shown);
  // The counter (D-247). The list without filters says how many cards are saved; that is remembered
  // while a filter or a search shows only some of them, less what is removed meanwhile.
  const [known, setKnown] = useState<{ saved: number; limit: number } | null>(
    () => keptValue('saved.counter') ?? null,
  );
  // After a language switch nothing counts as removed, so it is kept without the removed ones.
  useKeep('saved.counter', known && { ...known, saved: known.saved - removals.count });
  const limit = list.data?.pages[0]?.limit ?? known?.limit;
  const saved = list.data && !hasFilters ? total + removals.count : known?.saved;
  if (
    saved !== undefined &&
    limit !== undefined &&
    (saved !== known?.saved || limit !== known.limit)
  )
    setKnown({ saved, limit });
  const used = known ? known.saved - removals.count : 0;
  const actions = (c: SavedCard): CardActions => ({
    removed: removals.stateOf(c) === 'removed',
    onRemove: (bySwipe = false) => {
      playCue('dust');
      setSwiped(bySwipe);
      removals.remove([c]);
    },
  });
  const undoable = removals.latest;

  const languages = home.data?.languages ?? [];
  const directions = languages.flatMap((from) =>
    languages.map((to) => ({
      value: `${from.code}:${to.code}`,
      label:
        from.code === to.code
          ? strings.known.directionGloss(languageName(from))
          : strings.known.directionOption(languageName(from), languageName(to)),
    })),
  );

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2 pb-4">
        <h1 className="text-3xl font-semibold tracking-tight">{strings.saved.title}</h1>
        {list.data && hasFilters && total > 0 && (
          <p className="text-muted" aria-live="polite">
            {strings.saved.matching(total)}
          </p>
        )}
      </div>
      {home.data && !home.data.saved.enabled && (
        <p className="mb-4 rounded-[14px] border border-hint px-4 py-3 text-sm text-hint">
          {strings.saved.paused}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-border bg-surface p-4 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
        <div className="col-span-2 flex flex-col gap-1.5 md:col-span-4">
          <label htmlFor={ids.search} className="text-sm text-muted">
            {strings.known.search}
          </label>
          <Clearable label={strings.known.search}>
            <input
              id={ids.search}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={strings.known.searchPlaceholder}
              maxLength={100}
              className={selectClass}
            />
          </Clearable>
        </div>
        <Select
          id={ids.direction}
          label={strings.known.direction}
          value={direction}
          onChange={setDirection}
        >
          <option value="">{strings.known.all}</option>
          {directions.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </Select>
        <Select id={ids.topic} label={strings.known.topic} value={topicId} onChange={setTopicId}>
          <option value="">{strings.known.all}</option>
          {home.data?.topics.map((c) => (
            <option key={c.id} value={c.id}>
              {topicName(c)}
            </option>
          ))}
        </Select>
        <Select
          id={ids.sort}
          label={strings.known.sort}
          value={sort}
          onChange={(v) => setSort(v as TermListSort)}
        >
          <option value="newest">{strings.known.sortNewest}</option>
          <option value="oldest">{strings.known.sortOldest}</option>
          <option value="az">{strings.known.sortAz}</option>
        </Select>
      </div>

      <StickyRow ref={row}>
        <div
          role="group"
          aria-label={strings.saved.view}
          className="flex shrink-0 gap-1 rounded-[12px] border border-border p-1"
        >
          {(['list', 'cards'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => showView(v)}
              className={`min-h-10 rounded-[10px] px-4 text-sm ${view === v ? 'bg-accent-strong text-[var(--on-color)]' : 'text-muted hover:text-text'}`}
            >
              {v === 'list' ? strings.saved.viewList : strings.saved.viewCards}
            </button>
          ))}
        </div>
        {undoable ? (
          <UndoBar
            key={undoable.id}
            text={undoable.rows[0]!.text}
            status={strings.saved.removed}
            label={strings.saved.undoLabel(undoable.rows[0]!.text)}
            until={undoable.until}
            from={rowKey(undoable.rows[0]!)}
            takeFocus={!swiped}
            onUndo={() => {
              playCue('dustBack');
              removals.undo(undoable);
            }}
          />
        ) : (
          known && used > 0 && <SavedCounter used={used} limit={known.limit} />
        )}
      </StickyRow>

      {list.isPending ? (
        <p className="py-8 text-center text-muted">{strings.known.loading}</p>
      ) : list.isError ? (
        <div role="alert" className="py-8 text-center">
          <p className="text-dontknow">{failureText(list.error, strings.saved.loadFailed)}</p>
          <button type="button" className="mt-2 text-accent" onClick={() => void list.refetch()}>
            {strings.known.retry}
          </button>
        </div>
      ) : cards.length === 0 ? null : view === 'list' ? (
        <ul className="mt-2 flex flex-col gap-3" aria-label={strings.saved.title}>
          {cards.map((c) => (
            <SavedRow key={rowKey(c)} card={c} {...actions(c)} />
          ))}
        </ul>
      ) : (
        <ul
          className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label={strings.saved.title}
        >
          {cards.map((c) => (
            <SavedTile key={rowKey(c)} card={c} {...actions(c)} />
          ))}
        </ul>
      )}

      {list.data && shown === 0 && !list.hasNextPage && (
        <Empty filtered={hasFilters} late={cards.length > 0} />
      )}
      {list.hasNextPage && (
        <div className="mt-6 flex justify-center">
          <button
            type="button"
            className="min-h-11 rounded-[10px] border border-border px-4 hover:border-accent"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? strings.known.loading : strings.known.loadMore}
          </button>
        </div>
      )}
    </>
  );
}

function Select({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm text-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={selectClass}
      >
        {children}
      </select>
    </div>
  );
}

type CardActions = { removed: boolean; onRemove: (bySwipe?: boolean) => void };

function SavedRow({ card, removed, onRemove }: { card: SavedCard } & CardActions) {
  const ref = useDust(removed);
  useSwipeAway(ref, () => onRemove(true));
  const date = new Date(card.savedAt).toLocaleDateString(dateLocale(), { dateStyle: 'medium' });
  return (
    <li
      ref={ref}
      data-testid="swipe-row"
      data-row={rowKey(card)}
      className="removable swipe-row grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-[14px] border border-border bg-surface py-3.5 ps-4 pe-2"
    >
      <div className="min-w-0">
        <bdi dir={card.dir} lang={card.lang} className="text-lg font-semibold break-words">
          {card.text}
        </bdi>
        <p className="mt-0.5 text-sm">
          <span className="text-muted">
            {card.lang.toUpperCase()} → {card.langTarget.toUpperCase()}:{' '}
          </span>
          <bdi dir={card.targetDir} lang={card.langTarget}>
            {card.card ? backText(card.card) : strings.known.noBack}
          </bdi>
        </p>
        <div className="mt-2 flex min-h-5 flex-wrap items-center gap-2 text-xs">
          {card.topics.map((t) => (
            <span key={t.id} className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">
              {topicName(t)}
            </span>
          ))}
          <span className="text-muted">{strings.saved.savedOn(date)}</span>
        </div>
      </div>
      <button
        type="button"
        data-sound="none"
        aria-label={strings.saved.removeLabel(card.text)}
        title={strings.card.unsaveCard}
        data-removes=""
        onClick={() => onRemove()}
        className="-mt-1.5 flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-dontknow"
      >
        <span className="h-[22px] w-[22px]">
          <TrashIcon />
        </span>
      </button>
      <SwipeAway icon={<TrashIcon />} text={strings.saved.remove} />
    </li>
  );
}

/** The Cards view: a flippable card in its saved direction, hints on request, the bookmark to remove. */
function SavedTile({ card, removed, onRemove }: { card: SavedCard } & CardActions) {
  const ref = useDust(removed);
  const [side, setSide] = useKeptState<'front' | 'back'>(`saved.side.${rowKey(card)}`, 'front');
  const [hintsShown, setHintsShown] = useKeptState(`saved.hints.${rowKey(card)}`, false);
  if (!card.card) return null;
  const view: CardView = {
    ...card.card,
    direction: {
      langSource: card.lang,
      langTarget: card.langTarget,
      sourceDir: card.dir,
      targetDir: card.targetDir,
    },
    saved: true,
  };
  return (
    <li ref={ref} data-row={rowKey(card)} className="removable flex h-[26rem] flex-col">
      <FlipCard
        card={view}
        side={side}
        termAnimated
        hintsShown={hintsShown}
        onFlip={() => setSide((v) => (v === 'front' ? 'back' : 'front'))}
        onToggleHints={() => setHintsShown((v) => !v)}
        bookmark={{ state: 'saved', onPress: () => onRemove() }}
      />
    </li>
  );
}

/** Nothing saved, or nothing matches. `late`: after the last card's dust has settled (D-234). */
function Empty({ filtered, late }: { filtered: boolean; late: boolean }) {
  return (
    <AfterDust late={late}>
      <div className="mt-4 rounded-[14px] border border-border bg-surface p-6 text-center">
        {filtered ? (
          <p className="text-muted">{strings.known.noMatches}</p>
        ) : (
          <>
            <p className="text-lg font-semibold">{strings.saved.emptyTitle}</p>
            <p className="mx-auto mt-2 max-w-md text-muted">
              <ButtonText text={strings.saved.emptyBody} />
            </p>
          </>
        )}
      </div>
    </AfterDust>
  );
}
