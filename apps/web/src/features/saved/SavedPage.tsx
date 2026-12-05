import type { SavedCard, TermListFilter, TermListSort } from '@myvocab/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useState } from 'react';
import { SignInPrompt } from '../../components/SignInPrompt';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { HOME_QUERY_KEY, useHome, useSession } from '../../lib/session';
import { readJson, writeJson } from '../../lib/storage';
import { dateLocale, languageName, strings, topicName } from '../../strings';
import { backText, type CardView } from '../practice/card-view';
import { FlipCard } from '../practice/FlipCard';
import { useProgress } from '../practice/ProgressProvider';
import { useDebounced } from '../setup/useDebounced';

/** "My saved cards" (FR-L84, `/saved`). */
export function SavedPage() {
  const session = useSession();
  return (
    <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12">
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
  const queryClient = useQueryClient();
  const toast = useToast();
  const progress = useProgress();
  const home = useHome();
  const ids = { search: useId(), direction: useId(), topic: useId(), sort: useId() };
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState('');
  const [topicId, setTopicId] = useState('');
  const [sort, setSort] = useState<TermListSort>('newest');
  const [view, setView] = useState<View>(
    () => readJson('local', VIEW_KEY, (v): v is View => v === 'list' || v === 'cards') ?? 'list',
  );
  useEffect(() => writeJson('local', VIEW_KEY, view), [view]);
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
  const cards = list.data?.pages.flatMap((p) => p.cards) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;

  // Removing is sent at once and works while saving is paused (FR-L81).
  const remove = useMutation({
    mutationFn: (c: SavedCard) => api.removeSaved(c.termId, c.langTarget),
    onSuccess: () => {
      toast.show({ message: strings.saved.removed });
      void queryClient.invalidateQueries({ queryKey: ['saved'] });
      void queryClient.invalidateQueries({ queryKey: ['counts'] });
      void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
    },
    onError: () => toast.show({ message: strings.saved.removeFailed }),
  });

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
  const nameOf = (code: string) => {
    const l = languages.find((x) => x.code === code);
    return l ? languageName(l) : code.toUpperCase();
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3 pt-2 pb-4">
        <h1 className="text-3xl font-semibold tracking-tight">{strings.saved.title}</h1>
        {list.data && total > 0 && (
          <p className="text-muted" aria-live="polite">
            {strings.saved.count(total)}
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
          <input
            id={ids.search}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={strings.known.searchPlaceholder}
            maxLength={100}
            className={selectClass}
          />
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

      <div
        role="group"
        aria-label={strings.saved.view}
        className="mt-4 flex w-fit gap-1 rounded-[12px] border border-border p-1"
      >
        {(['list', 'cards'] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={`min-h-10 rounded-[10px] px-4 text-sm ${view === v ? 'bg-accent-strong text-[var(--on-color)]' : 'text-muted hover:text-text'}`}
          >
            {v === 'list' ? strings.saved.viewList : strings.saved.viewCards}
          </button>
        ))}
      </div>

      {list.isPending ? (
        <p className="py-8 text-center text-muted">{strings.known.loading}</p>
      ) : list.isError ? (
        <div role="alert" className="py-8 text-center">
          <p className="text-dontknow">{strings.saved.loadFailed}</p>
          <button type="button" className="mt-2 text-accent" onClick={() => void list.refetch()}>
            {strings.known.retry}
          </button>
        </div>
      ) : cards.length === 0 ? (
        <div className="mt-6 rounded-[14px] border border-border bg-surface p-6 text-center">
          {hasFilters ? (
            <p className="text-muted">{strings.known.noMatches}</p>
          ) : (
            <>
              <p className="text-lg font-semibold">{strings.saved.emptyTitle}</p>
              <p className="mx-auto mt-2 max-w-md text-muted">{strings.saved.emptyBody}</p>
            </>
          )}
        </div>
      ) : view === 'list' ? (
        <ul className="mt-4 flex flex-col gap-3" aria-label={strings.saved.title}>
          {cards.map((c) => (
            <SavedRow
              key={rowKey(c)}
              card={c}
              languageName={nameOf}
              busy={remove.isPending}
              onRemove={() => remove.mutate(c)}
            />
          ))}
        </ul>
      ) : (
        <ul
          className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          aria-label={strings.saved.title}
        >
          {cards.map((c) => (
            <SavedTile key={rowKey(c)} card={c} onRemove={() => remove.mutate(c)} />
          ))}
        </ul>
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

function SavedRow({
  card,
  languageName,
  busy,
  onRemove,
}: {
  card: SavedCard;
  languageName: (code: string) => string;
  busy: boolean;
  onRemove: () => void;
}) {
  const date = new Date(card.savedAt).toLocaleDateString(dateLocale(), { dateStyle: 'medium' });
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 rounded-[14px] border border-border bg-surface p-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <bdi dir={card.dir} lang={card.lang} className="text-lg font-semibold break-words">
            {card.text}
          </bdi>
          <span className="text-xs text-muted">{languageName(card.lang)}</span>
        </div>
        <p className="mt-1 text-sm">
          <span className="text-muted">
            {card.lang.toUpperCase()} → {card.langTarget.toUpperCase()}:{' '}
          </span>
          <bdi dir={card.targetDir} lang={card.langTarget}>
            {card.card ? backText(card.card) : strings.known.noAnswer}
          </bdi>
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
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
        onClick={onRemove}
        disabled={busy}
        className="min-h-11 rounded-[10px] border border-border px-3 text-sm hover:border-dontknow"
      >
        {strings.saved.remove}
      </button>
    </li>
  );
}

/** The Cards view: a flippable card in its saved direction, hints on request, the bookmark to remove. */
function SavedTile({ card, onRemove }: { card: SavedCard; onRemove: () => void }) {
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [hintsShown, setHintsShown] = useState(false);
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
    <li className="flex h-[26rem] flex-col">
      <FlipCard
        card={view}
        side={side}
        termAnimated
        hintsShown={hintsShown}
        onFlip={() => setSide((v) => (v === 'front' ? 'back' : 'front'))}
        onToggleHints={() => setHintsShown((v) => !v)}
        bookmark={{ state: 'saved', onPress: onRemove }}
      />
    </li>
  );
}
