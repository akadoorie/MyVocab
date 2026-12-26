import type { AdminLanguage, MeaningList, MeaningListQuery } from '@myvocab/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type MouseEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { backState } from '../../../components/BackLink';
import { Clearable } from '../../../components/ClearableField';
import { useToast } from '../../../components/Toast';
import { adminStrings as s } from '../../../strings-admin';
import { useDebounced } from '../../setup/useDebounced';
import { adminApi } from '../admin-api';
import { timeText } from '../LogsPage';
import { deployedText } from '../Dashboard';
import { useCatalog } from '../term-parts';
import {
  ErrorState,
  Field,
  ghostButton,
  IdBadge,
  inputClass,
  Loading,
  PageTitle,
  RefreshButton,
} from '../ui';

const s2 = s.meanings.list;
type Row = MeaningList['meanings'][number];
type Sort = NonNullable<MeaningListQuery['sort']>;
const SORTS: Sort[] = ['warnings', 'recent', 'az'];
const HERE = '/admin/meanings';

/**
 * Meanings (D-289): every meaning in one table, as the Audit log's, warnings first; a row opens its
 * Resolve page (D-288) with that meaning outlined.
 */
export function MeaningsPage() {
  const ids = { q: useId(), lang: useId(), sort: useId(), only: useId(), reviewed: useId() };
  const [q, setQ] = useState('');
  const [lang, setLang] = useState('');
  const [only, setOnly] = useState(false);
  const [showReviewed, setShowReviewed] = useState(false);
  const [sort, setSort] = useState<Sort>('warnings');
  const [flash, setFlash] = useState<string | null>(null);
  const { languages } = useCatalog();
  const debounced = useDebounced(q.trim(), 300);
  const query: MeaningListQuery = {
    ...(debounced ? { q: debounced } : {}),
    ...(lang ? { lang } : {}),
    ...(only ? { warnings: 'only' as const } : {}),
    ...(sort !== 'warnings' ? { sort } : {}),
    ...(showReviewed ? { reviewed: 'show' as const } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: ['admin', 'meanings', query],
    queryFn: ({ pageParam }) =>
      adminApi.meanings({ ...query, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = list.data?.pages.flatMap((p) => p.meanings) ?? [];
  const first = list.data?.pages[0];
  const langName = (code: string) => languages.find((l) => l.code === code)?.name ?? code;

  const queryClient = useQueryClient();
  const toast = useToast();
  /** Marks a warning "Reviewed" (D-290), or takes the mark back; the list is read again. */
  const mark = async (key: string, reviewed: boolean) => {
    try {
      await (reviewed ? adminApi.reviewWarning(key) : adminApi.unreviewWarning(key));
      if (reviewed)
        toast.show({
          message: s2.reviewedToast,
          action: { label: s.quickTerms.undo, onClick: () => void mark(key, false) },
        });
    } catch {
      toast.show({ message: s.common.genericError });
    }
    await queryClient.invalidateQueries({ queryKey: ['admin', 'meanings'] });
  };

  /** Another meaning a warning names: its row, if it is in the list; else the list shows only it. */
  const goTo = (id: string) => {
    const row = document.getElementById(`meaning-row-${id}`);
    if (!row) return setQ(id);
    row.scrollIntoView?.({ block: 'center' });
    setFlash(id);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{s2.title}</PageTitle>
        <div className="flex items-center gap-3">
          {list.dataUpdatedAt > 0 && (
            <span className="text-sm text-muted tabular-nums">
              {s.audit.updated(timeText(list.dataUpdatedAt))}
            </span>
          )}
          <RefreshButton
            label={s2.refresh}
            busy={list.isFetching && !list.isPending}
            onClick={() => void list.refetch()}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 rounded-[14px] border border-border bg-surface p-4 lg:grid-cols-4">
        <Field id={ids.q} label={s2.search} className="col-span-2 lg:col-span-1">
          <Clearable label={s2.search}>
            <input
              autoComplete="off"
              id={ids.q}
              type="search"
              value={q}
              maxLength={200}
              onChange={(e) => setQ(e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        <Field id={ids.lang} label={s2.language}>
          <select
            id={ids.lang}
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className={inputClass}
          >
            <option value="">{s2.allLanguages}</option>
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id={ids.sort} label={s2.sort}>
          <select
            id={ids.sort}
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className={inputClass}
          >
            {SORTS.map((x) => (
              <option key={x} value={x}>
                {s2.sorts[x]}
              </option>
            ))}
          </select>
        </Field>
        {/* Both switches in one cell: the filters stay on one line on a wide screen. */}
        <div className="col-span-2 flex flex-col lg:col-span-1">
          <label htmlFor={ids.only} className="flex min-h-9 items-center gap-2">
            <input
              id={ids.only}
              type="checkbox"
              checked={only}
              onChange={(e) => setOnly(e.target.checked)}
              className="h-5 w-5 accent-[var(--color-accent)]"
            />
            {s2.onlyWarnings}
          </label>
          <label htmlFor={ids.reviewed} className="flex min-h-9 items-center gap-2">
            <input
              id={ids.reviewed}
              type="checkbox"
              checked={showReviewed}
              onChange={(e) => setShowReviewed(e.target.checked)}
              className="h-5 w-5 accent-[var(--color-accent)]"
            />
            {s2.showReviewed}
          </label>
        </div>
      </div>
      {first && (
        <p className="text-sm text-muted" role="status" data-testid="meanings-count">
          {s2.count(first.total, first.withWarnings)}
        </p>
      )}
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-muted">{s2.empty}</p>
      ) : (
        // As the Audit log: the header row stays put while the rows scroll under it, and a narrow
        // screen scrolls the table sideways.
        <div className="max-h-[70dvh] overflow-auto rounded-[14px] border border-border bg-surface">
          <table className="w-full text-left text-sm" aria-label={s2.title}>
            <thead className="sticky top-0 z-10 bg-surface-2 text-muted">
              <tr>
                <th className="py-2 ps-3 pe-2 font-medium whitespace-nowrap">{s2.meaningColumn}</th>
                <th className="px-2 py-2 font-medium">{s2.termsColumn}</th>
                <th className="px-2 py-2 font-medium">{s2.glossesColumn}</th>
                <th className="py-2 ps-2 pe-3 font-medium">{s2.warningsColumn}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <MeaningRow
                  key={r.meaningId}
                  row={r}
                  languages={languages}
                  langName={langName}
                  flashed={flash === r.meaningId}
                  onGoTo={goTo}
                  onMark={(key, reviewed) => void mark(key, reviewed)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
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
    </div>
  );
}

/** Each language's items in one line: "en  Map, chart". */
function byLanguage<T>(items: readonly T[], langOf: (item: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const item of items) out.set(langOf(item), [...(out.get(langOf(item)) ?? []), item]);
  return [...out];
}

function MeaningRow({
  row,
  languages,
  langName,
  flashed,
  onGoTo,
  onMark,
}: {
  row: Row;
  languages: readonly AdminLanguage[];
  langName: (code: string) => string;
  flashed: boolean;
  onGoTo: (id: string) => void;
  onMark: (key: string, reviewed: boolean) => void;
}) {
  const navigate = useNavigate();
  const cell = 'px-2 py-2 align-top first:ps-3 last:pe-3';
  const warned = row.warnings.some((w) => !w.reviewed);
  const dirOf = (code: string) => languages.find((l) => l.code === code)?.dir ?? 'auto';
  const to = row.startTermId
    ? `/admin/meanings/around/${row.startTermId}?meaning=${row.meaningId}`
    : null;
  const state = backState(s.nav.meanings, HERE);
  const textOf = (termId: string) => row.terms.find((t) => t.termId === termId)?.text ?? '';
  const other = (id: string) => (
    <button
      type="button"
      title={s2.goTo(id)}
      aria-label={s2.goTo(id)}
      onClick={() => onGoTo(id)}
      className="font-mono text-xs text-accent hover:underline"
    >
      {id.slice(0, 8)}…
    </button>
  );
  // The whole row opens it too, except where a click has its own job (a link, ⧉, a meaning named).
  const openRow = (e: MouseEvent) => {
    if (to && !(e.target as HTMLElement).closest('a, button')) void navigate(to, { state });
  };

  return (
    <tr
      id={`meaning-row-${row.meaningId}`}
      data-testid="meaning-row"
      data-warned={warned || undefined}
      onClick={openRow}
      className={`scroll-mt-12 border-t border-border hover:bg-surface-2/60 ${to ? 'cursor-pointer' : ''} ${warned ? 'bg-hint/5' : ''} ${flashed ? 'outline-2 -outline-offset-2 outline-accent' : ''}`}
    >
      <td
        className={`${cell} border-s-[3px] whitespace-nowrap ${warned ? 'border-hint' : 'border-transparent'}`}
      >
        <IdBadge id={row.meaningId} nowrap shortOnPhone />
        <div className="text-xs text-muted tabular-nums">
          {deployedText(new Date(row.updatedAt).toISOString())}
        </div>
      </td>
      <td className={`${cell} min-w-48`}>
        {to ? (
          <Link
            to={to}
            state={state}
            aria-label={s2.open(row.terms.map((t) => t.text).join(' · '))}
            className="block hover:text-accent"
          >
            {byLanguage(row.terms, (t) => t.lang).map(([code, terms]) => (
              <div key={code}>
                <span className="me-1.5 text-xs text-muted">{code}</span>
                <bdi lang={code} dir={dirOf(code)}>
                  {terms.map((t) => t.text).join(', ')}
                </bdi>
              </div>
            ))}
          </Link>
        ) : (
          <span className="text-muted">{s2.noTerms}</span>
        )}
      </td>
      <td className={`${cell} max-w-60`}>
        {Object.entries(row.glosses).map(([code, text]) => (
          // Each gloss cut at its own end ("…" on the left in Hebrew), the whole in the tooltip.
          <div key={code} className="flex gap-1.5" title={text}>
            <span className="shrink-0 text-xs leading-5 text-muted">{code}</span>
            <span lang={code} dir={dirOf(code)} className="min-w-0 truncate">
              {text}
            </span>
          </div>
        ))}
      </td>
      <td className={`${cell} min-w-56`}>
        {row.warnings.map((w) => (
          <div
            key={w.key}
            data-testid="meaning-warning"
            data-reviewed={w.reviewed || undefined}
            className={`flex items-start gap-1 ${w.reviewed ? 'text-muted' : 'text-hint'}`}
          >
            <div className="min-w-0 flex-1">
              {w.reviewed && <span className="me-1 font-medium">{s2.reviewed}:</span>}
              {w.kind === 'similar' ? (
                <>
                  {s2.warning.similar(langName(w.lang), w.words.map((x) => `“⁨${x}⁩”`).join(', '))}{' '}
                  {other(w.other)}
                </>
              ) : w.kind === 'crowded' ? (
                s2.warning.crowded(w.count, langName(w.lang))
              ) : w.kind === 'oneLanguage' ? (
                s2.warning.oneLanguage
              ) : (
                <>
                  {s2.warning.samePair(textOf(w.termIds[0]), textOf(w.termIds[1]))} {other(w.other)}
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onMark(w.key, !w.reviewed)}
              title={w.reviewed ? s2.unreview : s2.review}
              aria-label={w.reviewed ? s2.unreview : s2.review}
              className="-my-2 grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text"
            >
              {w.reviewed ? '↶' : '✓'}
            </button>
          </div>
        ))}
      </td>
    </tr>
  );
}
