import type { QuickTerm } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { backState } from '../../components/BackLink';
import { CrossIcon } from '../../components/Icons';
import { ApiError } from '../../lib/api';
import { adminStrings as s } from '../../strings-admin';
import { StickyRow } from '../removal/StickyRow';
import { SwipeAway } from '../removal/SwipeAway';
import { UndoBar } from '../removal/UndoBar';
import { useRemovals } from '../removal/use-removals';
import { useSwipeAway } from '../removal/use-swipe-away';
import { adminApi } from './admin-api';
import { QUICK_TERMS_QUERY, QuickTermForm } from './QuickTermForm';
import { ErrorState, ghostButton, Loading, PageTitle } from './ui';

const t = s.quickTerms;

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
        <ErrorState onRetry={() => void list.refetch()} />
      ) : items.length === 0 && !removals.any ? (
        <p className="py-6 text-center text-muted">{t.empty}</p>
      ) : (
        <section aria-label={t.waiting(items.length)} className="flex flex-col">
          <StickyRow className="sticky-row--admin">
            <h2 className="shrink-0 text-sm font-semibold text-muted" aria-live="polite">
              {t.waiting(items.length)}
            </h2>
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
                />
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function QuickTermRow({
  q,
  now,
  here,
  onRemove,
}: {
  q: QuickTerm;
  now: number;
  here: ReturnType<typeof backState>;
  onRemove: (bySwipe?: boolean) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useSwipeAway(ref, () => onRemove(true));
  return (
    <li
      ref={ref}
      data-testid="swipe-row"
      data-row={q.id}
      className="removable swipe-row flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4 md:flex-row md:items-center"
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <bdi lang={q.lang} dir={q.dir} className="font-semibold break-words">
            {q.text}
          </bdi>
          <span className="text-xs text-muted">
            {q.lang.toUpperCase()} · {age(q.createdAt, now)}
          </span>
        </p>
        {q.note && (
          <p dir="auto" className="mt-1 text-sm break-words text-muted">
            {q.note}
          </p>
        )}
        {q.existingTerm && (
          <p className="mt-1 text-sm">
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
      <div className="flex gap-2 self-end md:self-auto">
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
          className={`${ghostButton} min-w-11 text-muted hover:text-dontknow`}
        >
          ✕
        </button>
      </div>
      <SwipeAway icon={<CrossIcon />} text={t.swipeRemove} />
    </li>
  );
}
