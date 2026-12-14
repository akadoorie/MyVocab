import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { backState } from '../../components/BackLink';
import { useToast } from '../../components/Toast';
import { adminStrings as s } from '../../strings-admin';
import { adminApi, errorMessage } from './admin-api';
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
 * it removes the entry. One whose letters are a term already links to that term instead.
 */
export function QuickTermsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: QUICK_TERMS_QUERY, queryFn: adminApi.quickTerms });
  const [now] = useState(() => Date.now());
  const remove = useMutation({
    mutationFn: (q: { id: string; text: string }) => adminApi.deleteQuickTerm(q.id),
    onSuccess: (_, q) => {
      toast.show({ message: t.removed(q.text) });
      void queryClient.invalidateQueries({ queryKey: QUICK_TERMS_QUERY });
    },
    onError: (e) =>
      toast.show({ message: errorMessage(e, s.common.genericError), durationMs: 8000 }),
  });
  const here = backState(t.title, '/admin/quick-terms');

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
      ) : list.data.quickTerms.length === 0 ? (
        <p className="py-6 text-center text-muted">{t.empty}</p>
      ) : (
        <section
          aria-label={t.waiting(list.data.quickTerms.length)}
          className="flex flex-col gap-2"
        >
          <h2 className="text-sm font-semibold text-muted">
            {t.waiting(list.data.quickTerms.length)}
          </h2>
          <ul className="flex flex-col gap-2">
            {list.data.quickTerms.map((q) => (
              <li
                key={q.id}
                className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4 md:flex-row md:items-center"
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
                    disabled={remove.isPending}
                    onClick={() => remove.mutate({ id: q.id, text: q.text })}
                    className={`${ghostButton} min-w-11 text-muted hover:text-dontknow`}
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
