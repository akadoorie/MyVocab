import type {
  KnownTerm,
  RestoreKnownRequest,
  TermDirection,
  TermListFilter,
  TermListSort,
} from '@myvocab/contracts';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useState } from 'react';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { Button3D } from '../../components/Button3D';
import { ButtonText } from '../../components/ButtonText';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { SignInPrompt } from '../../components/SignInPrompt';
import { useToast } from '../../components/Toast';
import { api } from '../../lib/api';
import { HOME_QUERY_KEY, useHome, useSession } from '../../lib/session';
import { dateLocale, languageName, strings, topicName } from '../../strings';
import { useDebounced } from '../setup/useDebounced';
import { backText } from '../practice/card-view';
import { useProgress } from '../practice/ProgressProvider';

/** "My known terms" (PRD §6.5, `/known`). */
export function KnownPage() {
  const session = useSession();
  const back = useBackFrom();
  return (
    <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 pb-12">
      {back && <BackLink text={strings.nav.backTo(back.label)} className="text-sm" />}
      {session.loading ? (
        <div className="h-64 animate-pulse rounded-[14px] bg-surface" aria-busy="true" />
      ) : session.user ? (
        <KnownList />
      ) : (
        <SignInPrompt />
      )}
    </main>
  );
}

/** A row is a term known in one direction (D-028). */
const rowKey = (item: { termId: string; langTarget: string }) =>
  `${item.termId}:${item.langTarget}`;
const keyOf = (item: KnownTerm): TermDirection => ({
  termId: item.termId,
  langTarget: item.langTarget,
});

const selectClass =
  'min-h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-base focus-visible:ring-2 focus-visible:ring-accent outline-none';

function KnownList() {
  const queryClient = useQueryClient();
  const progress = useProgress();
  const toast = useToast();
  const meta = useHome();
  const ids = {
    search: useId(),
    direction: useId(),
    topic: useId(),
    sort: useId(),
  };

  const [search, setSearch] = useState('');
  /** "from:to", e.g. "en:he" (D-028); empty = every direction. */
  const [direction, setDirection] = useState('');
  const [topicId, setTopicId] = useState('');
  const [sort, setSort] = useState<TermListSort>('newest');
  const q = useDebounced(search.trim(), 300);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);

  const filter: TermListFilter = useMemo(() => {
    const [lang, langTarget] = direction ? direction.split(':') : [];
    return {
      ...(q ? { q } : {}),
      ...(lang && langTarget ? { lang, langTarget } : {}),
      ...(topicId ? { topicId: Number(topicId) } : {}),
    };
  }, [q, direction, topicId]);
  const hasFilters = Object.keys(filter).length > 0;

  // Marks of a practice not sent yet would be missing from the list: send them first.
  useEffect(() => {
    void progress?.send();
  }, [progress]);

  const list = useInfiniteQuery({
    queryKey: ['known', filter, sort],
    queryFn: ({ pageParam }) =>
      api.knownList({ ...filter, sort, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = list.data?.pages.flatMap((p) => p.terms) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const selectedVisible = items.filter((i) => selected.has(rowKey(i))).map(keyOf);

  const restore = useMutation({
    mutationFn: (body: RestoreKnownRequest) => api.restoreKnown(body),
    onSuccess: ({ restored }) => {
      toast.show({ message: strings.known.returned(restored) });
      setSelected(new Set());
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['known'] });
      void queryClient.invalidateQueries({ queryKey: ['counts'] });
      void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
    },
    onError: () => toast.show({ message: strings.known.returnFailed }),
  });

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const languages = meta.data?.languages ?? [];
  const nameOfLanguage = (code: string) => {
    const lang = languages.find((l) => l.code === code);
    return lang ? languageName(lang) : code.toUpperCase();
  };
  // Every direction between the active languages; "English → English" is the gloss one.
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
        <h1 className="text-3xl font-semibold tracking-tight">{strings.known.title}</h1>
        {list.data && total > 0 && (
          <p className="text-muted" aria-live="polite">
            {strings.known.count(total)}
          </p>
        )}
      </div>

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
        <FilterSelect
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
        </FilterSelect>
        <FilterSelect
          id={ids.topic}
          label={strings.known.topic}
          value={topicId}
          onChange={setTopicId}
        >
          <option value="">{strings.known.all}</option>
          {meta.data?.topics.map((c) => (
            <option key={c.id} value={c.id}>
              {topicName(c)}
            </option>
          ))}
        </FilterSelect>
        <FilterSelect
          id={ids.sort}
          label={strings.known.sort}
          value={sort}
          onChange={(v) => setSort(v as TermListSort)}
        >
          <option value="newest">{strings.known.sortNewest}</option>
          <option value="oldest">{strings.known.sortOldest}</option>
          <option value="az">{strings.known.sortAz}</option>
        </FilterSelect>
      </div>

      {items.length > 0 && (
        <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-3 bg-bg/95 px-4 py-3 backdrop-blur">
          {selectedVisible.length > 0 ? (
            <>
              <Button3D
                disabled={restore.isPending}
                onClick={() => restore.mutate({ marks: selectedVisible })}
              >
                {strings.known.returnSelected(selectedVisible.length)}
              </Button3D>
              <button
                type="button"
                className="min-h-11 px-2 text-sm text-muted hover:text-text"
                onClick={() => setSelected(new Set())}
              >
                {strings.known.clearSelection}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="min-h-11 rounded-[10px] border border-border px-3 text-sm hover:border-accent"
              disabled={restore.isPending}
              onClick={() => setConfirming(true)}
            >
              {strings.known.returnAllFiltered(total)}
            </button>
          )}
        </div>
      )}

      {list.isPending ? (
        <p className="py-8 text-center text-muted">{strings.known.loading}</p>
      ) : list.isError ? (
        <div role="alert" className="py-8 text-center">
          <p className="text-dontknow">{strings.known.loadFailed}</p>
          <button type="button" className="mt-2 text-accent" onClick={() => void list.refetch()}>
            {strings.known.retry}
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-[14px] border border-border bg-surface p-6 text-center">
          {hasFilters ? (
            <p className="text-muted">{strings.known.noMatches}</p>
          ) : (
            <>
              <p className="text-lg font-semibold">{strings.known.emptyTitle}</p>
              <p className="mx-auto mt-2 max-w-md text-muted">
                <ButtonText text={strings.known.emptyBody} />
              </p>
            </>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-3" aria-label={strings.known.title}>
          {items.map((item) => (
            <KnownRow
              key={rowKey(item)}
              item={item}
              languageName={nameOfLanguage}
              selected={selected.has(rowKey(item))}
              onToggle={() => toggle(rowKey(item))}
              onReturn={() => restore.mutate({ marks: [keyOf(item)] })}
              busy={restore.isPending}
            />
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

      {confirming && (
        <ConfirmDialog
          title={strings.known.confirmTitle(total)}
          body={strings.known.confirmBody}
          confirmLabel={strings.known.confirm}
          cancelLabel={strings.known.cancel}
          busy={restore.isPending}
          onConfirm={() => restore.mutate({ filter })}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

function FilterSelect({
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

function KnownRow({
  item,
  languageName,
  selected,
  onToggle,
  onReturn,
  busy,
}: {
  item: KnownTerm;
  languageName: (code: string) => string;
  selected: boolean;
  onToggle: () => void;
  onReturn: () => void;
  busy: boolean;
}) {
  const checkboxId = useId();
  const date = new Date(item.knownAt).toLocaleDateString(dateLocale(), { dateStyle: 'medium' });
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-3 rounded-[14px] border border-border bg-surface p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <input
        id={checkboxId}
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        aria-label={strings.known.selectRow(
          item.text,
          `${item.lang.toUpperCase()} → ${item.langTarget.toUpperCase()}`,
        )}
        className="mt-1.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <bdi dir={item.dir} lang={item.lang} className="text-lg font-semibold break-words">
            {item.text}
          </bdi>
          {item.card?.multipleMeanings && (
            <span className="text-sm text-accent" title={strings.known.multipleMeanings}>
              <span aria-hidden="true">◆</span>
              <span className="sr-only">{strings.known.multipleMeanings}</span>
            </span>
          )}
          <span className="text-xs text-muted">{languageName(item.lang)}</span>
        </div>
        <p className="mt-1 text-sm">
          <span className="text-muted">
            {item.lang.toUpperCase()} → {item.langTarget.toUpperCase()}:{' '}
          </span>
          <bdi dir={item.targetDir} lang={item.langTarget}>
            {item.card ? backText(item.card) : strings.known.noAnswer}
          </bdi>
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {item.topics.map((c) => (
            <span key={c.id} className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">
              {topicName(c)}
            </span>
          ))}
          <span className="text-muted">{strings.known.knownOn(date)}</span>
          <span
            className={`rounded-full border px-2 py-0.5 ${item.knownInRound === 1 ? 'border-know text-know' : 'border-accent text-accent'}`}
          >
            {item.knownInRound === 1 ? strings.known.alreadyKnew : strings.known.learnedHere}
          </span>
        </div>
      </div>
      <button
        type="button"
        onClick={onReturn}
        disabled={busy}
        className="col-start-2 min-h-11 justify-self-start rounded-[10px] border border-border px-3 text-sm hover:border-accent sm:col-start-3 sm:row-start-1"
      >
        {strings.known.returnOne}
      </button>
    </li>
  );
}
