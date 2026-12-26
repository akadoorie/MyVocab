import type { LearnerStatView, RankedTermView } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { backState, BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { CHART_CARD, DailyBars, shortDay } from './DailyBars';
import { ErrorState, Loading, PageTitle } from './ui';
import { formatCount } from './UsagePage';

const l = s.learners;

/** `/admin/learners` (FR-A85–A88): how many people use FlipGloss and how much, as counts. */
export function LearnersPage() {
  const back = useBackFrom();
  const learners = useQuery({ queryKey: ['admin', 'learners'], queryFn: adminApi.learners });
  if (learners.isError)
    return <ErrorState error={learners.error} onRetry={() => void learners.refetch()} />;
  if (!learners.data) return <Loading />;
  const d = learners.data;
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <PageTitle>{l.title}</PageTitle>
      <ul className="grid gap-3 lg:grid-cols-2">
        {d.stats.map((stat) => (
          <StatCard
            key={stat.id}
            stat={stat}
            extra={stat.id === 'signups' ? l.registered(formatCount(d.registered)) : null}
          />
        ))}
      </ul>
      <div className="grid gap-3 lg:grid-cols-2">
        <Ranking title={l.mostKnown} terms={d.mostKnown} rankedOn={d.rankedOn} />
        <Ranking
          title={l.fewestKnown}
          scope={l.fewestScope}
          terms={d.fewestKnown}
          rankedOn={d.rankedOn}
        />
      </div>
    </div>
  );
}

function StatCard({ stat, extra }: { stat: LearnerStatView; extra: string | null }) {
  const name = l.names[stat.id];
  const notes = [l.week(formatCount(stat.week)), l.month(formatCount(stat.month))];
  if (extra) notes.push(extra);
  return (
    <li className={CHART_CARD} data-testid={`stat-${stat.id}`}>
      <div className="flex flex-col gap-2">
        <h2 className="font-semibold">{name}</h2>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold">{formatCount(stat.today)}</span>
          <span className="text-sm text-muted">{l.today}</span>
        </p>
        <p className="text-sm text-muted">{notes.join(' · ')}</p>
      </div>
      <DailyBars label={s.usage.chart(name)} history={stat.history} format={formatCount} />
    </li>
  );
}

function Ranking({
  title,
  scope,
  terms,
  rankedOn,
}: {
  title: string;
  scope?: string;
  terms: RankedTermView[];
  rankedOn: string | null;
}) {
  return (
    <section className="flex flex-col gap-2 rounded-[14px] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-semibold">
          {title}
          {scope && <span className="font-normal text-muted"> · {scope}</span>}
        </h2>
        {rankedOn && <span className="text-xs text-muted">{l.counted(shortDay(rankedOn))}</span>}
      </div>
      {terms.length === 0 ? (
        <p className="text-sm text-muted">{l.none}</p>
      ) : (
        <ol className="flex flex-col text-sm">
          {terms.map((t, i) => (
            <li key={t.termId} className="flex items-baseline gap-2 py-0.5">
              <span className="w-5 text-end text-muted tabular-nums">{i + 1}</span>
              <Link
                to={`/admin/terms/${t.termId}`}
                state={backState(l.title, '/admin/learners')}
                className="min-w-0 truncate hover:text-accent"
                dir="auto"
              >
                {t.text}
              </Link>
              <span className="text-xs text-muted uppercase">{t.lang}</span>
              <span className="ms-auto text-muted tabular-nums">{l.learnersCount(t.known)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
