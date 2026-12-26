import { BULK_TOPICS_MAX, type AdminTermListQuery } from '@myvocab/contracts';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { readJson, writeJson } from '../../lib/storage';
import { BackLink, backState, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { useDebounced } from '../setup/useDebounced';
import { adminApi, errorMessage } from './admin-api';
import { timeText } from './LogsPage';
import {
  Badge,
  ErrorState,
  Field,
  formatDate,
  ghostButton,
  IdBadge,
  inputClass,
  Loading,
  PageTitle,
  RefreshButton,
} from './ui';
import { Clearable } from '../../components/ClearableField';

type YesNo = '' | 'true' | 'false';
type Sort = 'updated' | 'text' | 'created' | 'saved';

/** The list's search, filters and sort, kept for this tab so coming back shows the same list. */
type ListState = {
  search: string;
  lang: string;
  topicId: string;
  isCard: YesNo;
  awaiting: YesNo;
  sample: YesNo;
  multiple: YesNo;
  gap: string;
  sort: Sort;
};
const LIST_KEY = 'myvocab.admin.terms';
/** The Gaps filter's kinds (`not_playable` takes a language: `not_playable:he`). */
const GAP_KINDS = ['no_meanings', 'not_playable', 'on_no_card', 'unused_meaning'];
const DEFAULT_LIST: ListState = {
  search: '',
  lang: '',
  topicId: '',
  isCard: '',
  awaiting: '',
  sample: '',
  multiple: '',
  gap: '',
  sort: 'updated',
};

/** Filters a link sets on its way here (a Dashboard box): the rest start empty. */
export type TermsLinkState = { terms?: Partial<ListState> };

function savedList(): ListState {
  const saved = readJson(
    'session',
    LIST_KEY,
    (v): v is Partial<ListState> => typeof v === 'object' && v !== null,
  );
  const merged = { ...DEFAULT_LIST, ...saved };
  const valid = Object.keys(DEFAULT_LIST).every(
    (k) => typeof merged[k as keyof ListState] === typeof DEFAULT_LIST[k as keyof ListState],
  );
  if (!valid) return DEFAULT_LIST;
  // A gap filter saved by an older version, with a kind since renamed or removed (D-301), starts
  // empty.
  const gapKind = merged.gap.split(':')[0] ?? '';
  return merged.gap && !GAP_KINDS.includes(gapKind) ? { ...merged, gap: '' } : merged;
}

/** `/admin/terms` (FR-A10): search, filters, sort, 50 at a time with "Load more"; bulk topics. */
export function TermsPage() {
  const ids = {
    q: useId(),
    lang: useId(),
    topic: useId(),
    card: useId(),
    awaiting: useId(),
    sample: useId(),
    multiple: useId(),
    gap: useId(),
    sort: useId(),
  };
  const queryClient = useQueryClient();
  // Back from a term (or the menu) shows the list as it was left, in this tab.
  // A link with filters (a Dashboard box) starts from them instead.
  const location = useLocation();
  const navigate = useNavigate();
  const linked = (location.state as TermsLinkState | null)?.terms;
  const [state, setState] = useState(() => (linked ? { ...DEFAULT_LIST, ...linked } : savedList()));
  // Used once: back here from a term shows the list as it was left, not the link's filters again.
  useEffect(() => {
    if (!linked) return;
    const { terms: _used, ...rest } = location.state as TermsLinkState & Record<string, unknown>;
    void navigate(location.pathname, { replace: true, state: rest });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof ListState>(key: K, value: ListState[K]) =>
    setState((v) => ({ ...v, [key]: value }));
  useEffect(() => writeJson('session', LIST_KEY, state), [state]);
  const q = useDebounced(state.search.trim(), 300);

  const languages = useQuery({ queryKey: ['admin', 'languages'], queryFn: adminApi.languages });
  const topics = useQuery({ queryKey: ['admin', 'topics', 'names'], queryFn: adminApi.topicNames });
  // Every language, inactive ones too: "No Arabic translation" helps prepare a new one (D-027).
  const allLangs = languages.data?.languages ?? [];

  const params: AdminTermListQuery = {
    sort: state.sort,
    ...(q ? { q } : {}),
    ...(state.lang ? { lang: state.lang } : {}),
    ...(state.topicId ? { topicId: Number(state.topicId) } : {}),
    ...(state.isCard ? { isCard: state.isCard } : {}),
    ...(state.awaiting ? { awaitingApproval: state.awaiting } : {}),
    ...(state.sample ? { inSampleSet: state.sample } : {}),
    ...(state.multiple ? { multipleMeanings: state.multiple } : {}),
    ...(state.gap ? { gap: state.gap } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: ['admin', 'terms', params],
    queryFn: ({ pageParam }) =>
      adminApi.terms({ ...params, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.pages.flatMap((p) => p.terms) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;

  // Bulk topics (FR-A10a): ticked terms, or every term matching the filters.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectingAll, setSelectingAll] = useState(false);
  const [bulkTopic, setBulkTopic] = useState('');
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<string | null>(null);
  useEffect(() => {
    setSelected(new Set());
    setBulkResult(null);
  }, [JSON.stringify(params)]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) =>
    setSelected((v) => {
      const next = new Set(v);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function selectAll() {
    setSelectingAll(true);
    const all = new Set<string>();
    let cursor: string | undefined;
    try {
      do {
        const page = await adminApi.terms({ ...params, ...(cursor ? { cursor } : {}) });
        for (const t of page.terms) all.add(t.termId);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      setSelected(all);
    } finally {
      setSelectingAll(false);
    }
  }

  async function applyBulk(kind: 'add' | 'remove') {
    const topicId = Number(bulkTopic);
    if (!topicId || selected.size === 0) return;
    const termIds = [...selected];
    const totals = { changed: 0, unchanged: 0, skipped: 0 };
    setBulkResult(null);
    try {
      // Sent in parts (the server takes 200 terms per request); one result for all of them.
      for (let i = 0; i < termIds.length; i += BULK_TOPICS_MAX) {
        setBulkBusy(s.terms.bulkWorking(i, termIds.length));
        const res = await adminApi.bulkTopics({
          termIds: termIds.slice(i, i + BULK_TOPICS_MAX),
          [kind]: topicId,
        });
        totals.changed += res.changed;
        totals.unchanged += res.unchanged;
        totals.skipped += res.skipped;
      }
      setBulkResult(s.terms.bulkResult(totals.changed, totals.unchanged, totals.skipped));
    } catch (e) {
      setBulkResult(errorMessage(e, s.common.genericError));
    } finally {
      setBulkBusy(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
    }
  }

  const select = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: [string, string][],
    /** Two columns wide, for long options ("No English gloss"). */
    wide = false,
  ) => {
    const field = (
      <Field id={id} label={label}>
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        >
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
      </Field>
    );
    return wide ? <div className="col-span-2">{field}</div> : field;
  };
  const yesNo: [string, string][] = [
    ['', s.common.all],
    ['true', s.common.yes],
    ['false', s.common.no],
  ];
  const langName = (code: string) =>
    allLangs.find((l) => l.code === code)?.name ?? code.toUpperCase();

  // Opened from the Dashboard: the way back; what it opens comes back here (D-157).
  const back = useBackFrom();
  const fromTerms = backState(s.terms.title, '/admin/terms');

  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{s.terms.title}</PageTitle>
        <div className="flex items-center gap-3">
          {list.dataUpdatedAt > 0 && (
            <span className="text-sm text-muted tabular-nums">
              {s.audit.updated(timeText(list.dataUpdatedAt))}
            </span>
          )}
          {/* Reads the loaded pages again with the same filters; ticked terms stay ticked. */}
          <RefreshButton
            label={s.terms.refresh}
            busy={list.isFetching && !list.isPending && !list.isFetchingNextPage}
            onClick={() => void list.refetch()}
          />
          <Link
            to="/admin/terms/new"
            state={fromTerms}
            className={`${ghostButton} flex items-center`}
          >
            + {s.terms.newTerm}
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-border bg-surface p-4 lg:grid-cols-4">
        <Field id={ids.q} label={s.common.search} className="col-span-2">
          <Clearable label={s.common.search}>
            <input
              autoComplete="off"
              id={ids.q}
              type="search"
              value={state.search}
              maxLength={100}
              placeholder={s.terms.searchPlaceholder}
              onChange={(e) => set('search', e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        {select(ids.lang, s.terms.language, state.lang, (v) => set('lang', v), [
          ['', s.common.all],
          ...allLangs.map((l): [string, string] => [l.code, l.name]),
        ])}
        {select(ids.topic, s.terms.topic, state.topicId, (v) => set('topicId', v), [
          ['', s.common.all],
          ...(topics.data?.topics ?? []).map((c): [string, string] => [String(c.id), c.name]),
        ])}
        {select(ids.card, s.terms.card, state.isCard, (v) => set('isCard', v as YesNo), yesNo)}
        {select(
          ids.awaiting,
          s.terms.awaiting,
          state.awaiting,
          (v) => set('awaiting', v as YesNo),
          yesNo,
        )}
        {select(ids.sample, s.terms.sampleSet, state.sample, (v) => set('sample', v as YesNo), [
          ['', s.common.all],
          ['true', s.terms.inSampleSet],
          ['false', s.terms.notInSampleSet],
        ])}
        {select(
          ids.multiple,
          s.terms.multipleMeanings,
          state.multiple,
          (v) => set('multiple', v as YesNo),
          yesNo,
        )}
        {select(
          ids.gap,
          s.terms.gaps,
          state.gap,
          (v) => set('gap', v),
          [
            ['', s.terms.gapNone],
            ['on_no_card', s.terms.gapOnNoCard],
            ['unused_meaning', s.terms.gapUnusedMeaning],
            ['no_meanings', s.terms.gapMeanings],
            ...allLangs.map((l): [string, string] => [
              `not_playable:${l.code}`,
              s.terms.gapNotPlayable(l.name),
            ]),
          ],
          true,
        )}
        {select(ids.sort, s.terms.sort, state.sort, (v) => set('sort', v as Sort), [
          ['updated', s.terms.sortUpdated],
          ['text', s.terms.sortText],
          ['created', s.terms.sortCreated],
          ['saved', s.terms.sortSaved],
        ])}
      </div>

      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-end gap-3 rounded-[14px] border border-accent bg-surface p-4">
          <p className="min-h-11 py-2 font-medium">{s.terms.selected(selected.size)}</p>
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted">{s.terms.bulkTopic}</span>
            <select
              value={bulkTopic}
              onChange={(e) => setBulkTopic(e.target.value)}
              className={inputClass}
            >
              <option value="">—</option>
              {/* Not the built-in "Other": it fills itself with the terms with no topic (D-298). */}
              {(topics.data?.topics ?? [])
                .filter((c) => !c.builtin)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            className={ghostButton}
            disabled={!bulkTopic || !!bulkBusy}
            onClick={() => void applyBulk('add')}
          >
            {s.terms.bulkAdd}
          </button>
          <button
            type="button"
            className={ghostButton}
            disabled={!bulkTopic || !!bulkBusy}
            onClick={() => void applyBulk('remove')}
          >
            {s.terms.bulkRemove}
          </button>
          <button type="button" className={ghostButton} onClick={() => setSelected(new Set())}>
            {s.terms.clearSelection}
          </button>
          <p role="status" className="w-full text-sm text-muted">
            {bulkBusy ?? bulkResult ?? ''}
          </p>
        </div>
      )}

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-muted">{s.terms.empty}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted" aria-live="polite">
              {s.terms.count(total)}
            </p>
            {selected.size < total && (
              <button
                type="button"
                className={ghostButton}
                disabled={selectingAll}
                onClick={() => void selectAll()}
              >
                {selectingAll ? s.terms.selectingAll : s.terms.selectAll(total)}
              </button>
            )}
          </div>
          <ul className="flex flex-col gap-2" aria-label={s.terms.title}>
            {rows.map((t) => (
              <li
                key={t.termId}
                className={`flex items-start gap-3 rounded-[14px] border bg-surface p-4 ${selected.has(t.termId) ? 'border-accent' : 'border-border'}`}
              >
                <input
                  type="checkbox"
                  checked={selected.has(t.termId)}
                  onChange={() => toggle(t.termId)}
                  aria-label={s.terms.select(t.text)}
                  className="mt-1 h-5 w-5 shrink-0 accent-[var(--accent)]"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <Link
                        to={`/admin/terms/${t.termId}`}
                        state={fromTerms}
                        className="font-semibold break-words hover:text-accent"
                      >
                        <bdi lang={t.lang} dir={t.dir}>
                          {t.text}
                        </bdi>
                      </Link>
                      {t.multipleMeanings && (
                        <span className="text-accent" title={s.terms.multipleMeanings}>
                          ◆
                        </span>
                      )}
                      {!t.isCard && <Badge>{s.terms.cardNo}</Badge>}
                      {t.awaitingApproval && <Badge tone="hint">{s.terms.awaitingBadge}</Badge>}
                      {t.inSampleSet && <Badge tone="hint">{s.terms.sampleBadge}</Badge>}
                      <span className="text-xs text-muted">{langName(t.lang)}</span>
                    </p>
                    <IdBadge id={t.termId} />
                    {t.topics.length > 0 && (
                      <p className="mt-1 text-xs text-muted">
                        {t.topics.map((c) => c.name).join(' · ')}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {allLangs
                      .filter((l) => l.code !== t.lang)
                      .map((l) => (
                        <Badge
                          key={l.code}
                          tone={t.translationCounts[l.code] ? 'know' : 'dontknow'}
                        >
                          {s.terms.translations(
                            l.code.toUpperCase(),
                            t.translationCounts[l.code] ?? 0,
                          )}
                        </Badge>
                      ))}
                    <Badge tone={t.glossLangs.length > 0 ? 'know' : 'dontknow'}>
                      {s.terms.glosses}{' '}
                      {t.glossLangs.length > 0 ? t.glossLangs.join(' ').toUpperCase() : '✕'}
                    </Badge>
                    <Badge>{s.terms.hints(t.hintCount)}</Badge>
                    {t.savedCount > 0 && (
                      <Badge tone="accent">{s.terms.savedBy(t.savedCount)}</Badge>
                    )}
                    <span className="text-xs text-muted">{formatDate(t.updatedAt)}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {list.hasNextPage && (
            <div className="flex justify-center">
              <button
                type="button"
                className={ghostButton}
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {list.isFetchingNextPage ? s.common.loading : s.common.loadMore}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
