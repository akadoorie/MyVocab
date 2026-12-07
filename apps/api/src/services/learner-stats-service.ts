import {
  LEARNER_METRICS,
  type AdminLearners,
  type LearnerMetric,
  type RankedTermView,
} from '@myvocab/contracts';
import { dayMinus, utcDay } from '@myvocab/core';
import type { EventCounts, EventDay } from '../lib/app-events';
import type { D1LearnerStats, LearnerDailyRow } from '../repositories/d1/learner-stats';

/** A day's event statistics from the app's counted events. */
function eventCounts(day: string, events: readonly EventDay[]) {
  const e = events.find((d) => d.day === day);
  return {
    signinFailures: (e?.signin_error ?? 0) + (e?.signin_refused ?? 0),
    botcheckFailures: e?.botcheck_failed ?? 0,
  };
}

/** Days on the page: today and the 29 before it. */
const DAYS = 30;
const WEEK = 7;
/** "Known by fewest" lists only cards at least this old (FR-A87). */
const MIN_CARD_AGE_MS = 30 * 86_400_000;

/**
 * The Learners page (PRD §7.11, FR-A85–A88): how many people use FlipGloss and how much, as counts.
 * The hourly job keeps one number per statistic per day in `learner_daily`, since the counters
 * behind them are deleted after 48 hours (learners' card counters after 31 days).
 */
export class LearnerStatsService {
  constructor(
    private readonly deps: {
      stats: D1LearnerStats;
      /** Failed sign-ins and bot checks (Analytics Engine); null when not connected. */
      events?: EventCounts | null;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /**
   * The hourly job (FR-A86): yesterday's and today's numbers (yesterday is final after midnight); on
   * the first run also the known marks and sign-ups the tables still hold for the last 30 days; once
   * a UTC day, the two known-term lists. Returns the rows written.
   */
  async snapshot(): Promise<number> {
    const { stats } = this.deps;
    const now = this.now();
    const today = utcDay(now);
    const rows: LearnerDailyRow[] = [];
    if (!(await stats.hasHistory())) rows.push(...(await stats.history(dayMinus(today, DAYS - 1))));
    const events = await this.readEvents(dayMinus(today, 1), today);
    for (const day of [dayMinus(today, 1), today]) {
      const counts = await stats.dayCounts(day);
      for (const [metric, value] of Object.entries(counts))
        rows.push({ day, metric: metric as LearnerMetric, value });
      // Only when they could be read: an unknown day stays "no data", not 0.
      if (events) {
        for (const [metric, value] of Object.entries(eventCounts(day, events)))
          rows.push({ day, metric: metric as LearnerMetric, value });
      }
    }
    const written = await stats.upsert(rows, now);
    if ((await stats.rankedOn()) !== today) await stats.rank(today, now - MIN_CARD_AGE_MS);
    return written;
  }

  /** The counted events from `since` to `until`; null when not connected or not readable. */
  private async readEvents(since: string, until: string): Promise<EventDay[] | null> {
    if (!this.deps.events) return null;
    try {
      return await this.deps.events.daily(since, until);
    } catch (error) {
      console.error(
        JSON.stringify({ level: 'error', msg: 'events read failed', name: (error as Error).name }),
      );
      return null;
    }
  }

  /** GET /api/admin/learners (FR-A85). Reads only. */
  async report(): Promise<AdminLearners> {
    const { stats } = this.deps;
    const today = utcDay(this.now());
    const first = dayMinus(today, DAYS - 1);
    const [stored, counts, events, activeWeek, activeMonth, registered, ranks] = await Promise.all([
      stats.since(first),
      stats.dayCounts(today),
      this.readEvents(today, today),
      stats.activeBetween(dayMinus(today, WEEK - 1), today),
      stats.activeBetween(first, today),
      stats.registered(),
      stats.ranks(),
    ]);
    const live: Partial<Record<LearnerMetric, number>> = {
      ...counts,
      ...(events ? eventCounts(today, events) : {}),
    };
    const days = Array.from({ length: DAYS }, (_, i) => dayMinus(today, DAYS - 1 - i));
    const value = new Map(stored.map((r) => [`${r.day}:${r.metric}`, r.value]));
    const sum = (h: { value: number | null }[]) => h.reduce((a, d) => a + (d.value ?? 0), 0);
    const statFor = (id: LearnerMetric) => {
      const history = days.map((day) => {
        const kept = value.get(`${day}:${id}`) ?? null;
        // Today: live, but never below what the hourly job saw (a day's number never goes down).
        const seen = live[id];
        if (day !== today) return { day, value: kept };
        return { day, value: seen === undefined ? kept : Math.max(kept ?? 0, seen) };
      });
      return {
        id,
        today: history.at(-1)!.value ?? 0,
        week: id === 'active' ? activeWeek : sum(history.slice(-WEEK)),
        month: id === 'active' ? activeMonth : sum(history),
        history,
      };
    };
    const list = (name: 'most' | 'fewest'): RankedTermView[] =>
      ranks
        .filter((r) => r.list === name)
        .map(({ termId, text, lang, known }) => ({ termId, text, lang, known }));
    return {
      registered,
      stats: LEARNER_METRICS.map(statFor),
      mostKnown: list('most'),
      fewestKnown: list('fewest'),
      rankedOn: ranks[0]?.day ?? null,
    };
  }
}
