/**
 * Usage meters (PRD §7.10, D-189): Cloudflare's published limits per plan, and the status and
 * forecasts the admin Usage page shows. Pure: the API gathers the daily numbers, this decides.
 *
 * Only Cloudflare's own published numbers live here; which plan the app is on is an admin
 * setting. Re-check them with REVISITED-ISSUES #12 (last checked 2026-12-06).
 */

export type CloudflarePlan = 'free' | 'paid';

/** The numbers stored per UTC day (one `usage_daily` row each). Account totals. */
export const USAGE_METRICS = [
  'requests',
  /** Requests Cloudflare stopped for going over the CPU limit. */
  'cpuStopped',
  /** Total CPU time (ms), billed on the Paid plan. */
  'cpuMs',
  'cpuP50Ms',
  'cpuP99Ms',
  'rowsRead',
  'rowsWritten',
  /** The slowest 5% of database query batches (ms). */
  'dbTimeP95Ms',
  /** The largest database's size (bytes). */
  'dbSizeBytes',
  /** Requests that failed inside Cloudflare (an uncaught exception or a limit), account total. */
  'cfErrors',
  /** Requests the app answered with a 500 (counted by the app itself, Analytics Engine). */
  'serverErrors',
  /**
   * The split by who called (D-215), counted by the app (Analytics Engine): API requests and 500s
   * from guests and from registered learners. The rest of a total is "other" (admin screens, the
   * hourly job, health checks, Cloudflare's own failures). Missing on days before the labels.
   */
  'requestsGuest',
  'requestsRegistered',
  'serverErrorsGuest',
  'serverErrorsRegistered',
] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

/** One UTC day's numbers; a metric may be missing (not measured that day). */
export type UsageDay = { day: string } & Partial<Record<UsageMetric, number>>;

export type MeterId =
  'requests' | 'rowsRead' | 'rowsWritten' | 'dbSize' | 'cpu' | 'dbTime' | 'errors';
export type MeterStatus = 'ok' | 'warn' | 'danger';

type Allowance = {
  /** The hard limit (Free) or the included allowance (Paid). */
  limit: number;
  period: 'day' | 'month';
  /** Paid only: dollars per unit above the allowance. */
  overagePerUnit?: number;
};

const MB = 1_000_000;
const GB = 1_000_000_000;

/**
 * When PLAN_LIMITS were last compared with Cloudflare's pages (PLAN_LIMIT_SOURCES); the Usage page
 * shows it. Cloudflare offers no API for the limits, so update both when they change.
 */
export const PLAN_LIMITS_CHECKED = '2026-12-06';
/** Where Cloudflare publishes the limits of both plans. */
export const PLAN_LIMIT_SOURCES = {
  workers: 'https://developers.cloudflare.com/workers/platform/pricing/',
  d1: 'https://developers.cloudflare.com/d1/platform/pricing/',
} as const;

/** Cloudflare's published limits (Workers and D1 pricing pages, checked PLAN_LIMITS_CHECKED). */
export const PLAN_LIMITS: Record<
  CloudflarePlan,
  {
    requests: Allowance;
    rowsRead: Allowance;
    rowsWritten: Allowance;
    /** The size limit of one database. */
    dbSizeBytes: number;
    /** CPU time allowed per request (ms). */
    cpuPerRequestMs: number;
    /** Paid only: storage included for the account, and the price above it. */
    storageIncludedBytes?: number;
    storagePerGbMonth?: number;
    /** Paid only: CPU milliseconds included per month, and the price above them. */
    cpuMsIncluded?: number;
    cpuPerMillionMs?: number;
  }
> = {
  free: {
    requests: { limit: 100_000, period: 'day' },
    rowsRead: { limit: 5_000_000, period: 'day' },
    rowsWritten: { limit: 100_000, period: 'day' },
    dbSizeBytes: 500 * MB,
    cpuPerRequestMs: 10,
  },
  paid: {
    requests: { limit: 10_000_000, period: 'month', overagePerUnit: 0.3 / 1_000_000 },
    rowsRead: { limit: 25_000_000_000, period: 'month', overagePerUnit: 0.001 / 1_000_000 },
    rowsWritten: { limit: 50_000_000, period: 'month', overagePerUnit: 1 / 1_000_000 },
    dbSizeBytes: 10 * GB,
    cpuPerRequestMs: 30_000,
    storageIncludedBytes: 5 * GB,
    storagePerGbMonth: 0.75,
    cpuMsIncluded: 30_000_000,
    cpuPerMillionMs: 0.02,
  },
};

/** Amber from 70%, red from 90% of a limit. */
export const WARN_PERCENT = 70;
export const DANGER_PERCENT = 90;
/** Today's pace is shown once this much of the UTC day has passed. */
export const PACE_MIN_HOURS = 2;
/** A trend needs at least this many full days. */
export const TREND_MIN_DAYS = 7;
const TREND_DAYS = 30;
const HISTORY_DAYS = 30;
/**
 * Database response time has no limit: amber at 3× its typical value (and at least 10 ms), red at
 * 10× (and at least 50 ms). The floors keep sub-millisecond noise quiet.
 */
const DB_TIME_WARN = { factor: 3, floorMs: 10 };
const DB_TIME_DANGER = { factor: 10, floorMs: 50 };
/**
 * Server errors: no hard limit, so relative to a typical day (the median of the last 30), with
 * floors so a quiet app isn't alarmed by one or two (D-192).
 */
const ERRORS_WARN = { factor: 3, floor: 5 };
const ERRORS_DANGER = { factor: 10, floor: 20 };
/** How far the CPU meter looks back for stopped requests. */
const CPU_WINDOW_DAYS = 7;

export type Meter = {
  id: MeterId;
  status: MeterStatus;
  /** Today's value (day), month to date (month), or now (size, times, stopped requests). */
  value: number;
  /** The limit or allowance; null when there is none (CPU stopped requests, response time). */
  limit: number | null;
  period: 'day' | 'month' | 'now' | 'week';
  /** value / limit, in percent; null without a limit. */
  percent: number | null;
  /** Where the period ends at today's pace (percent of the limit); null when too early. */
  pacePercent: number | null;
  /** Days until a typical day (or the size) reaches 80% of the limit; null when not rising. */
  daysTo80: number | null;
  /** The busiest of the last 7 days, against a daily limit. */
  peak: { day: string; percent: number } | null;
  /** Paid plan: the estimated extra cost this month in dollars, at the current pace. */
  extraCost: number | null;
  /** Extra numbers: CPU (typical and slowest 1%), response time (typical value it's judged by). */
  detail: Record<string, number | null>;
  /**
   * The value's guest and registered parts (D-215), for the requests and errors meters on days
   * the split was counted; the rest of the value is "other".
   */
  split?: UsageSplit | null;
  /** The last 30 days, today last. */
  history: ({ day: string; value: number | null } & { split?: UsageSplit | null })[];
};

export type UsageSplit = { guest: number; registered: number };

export type UsageReport = {
  plan: CloudflarePlan;
  meters: Meter[];
  /** The meter to show on the Dashboard: the worst status, then the highest percent. */
  headline: MeterId;
  status: MeterStatus;
  /** Paid plan: the total estimated extra cost this month (dollars). */
  extraCost: number | null;
};

const RANK: Record<MeterStatus, number> = { ok: 0, warn: 1, danger: 2 };

export function statusFor(percent: number | null): MeterStatus {
  if (percent === null) return 'ok';
  if (percent >= DANGER_PERCENT) return 'danger';
  if (percent >= WARN_PERCENT) return 'warn';
  return 'ok';
}

function worst(...statuses: MeterStatus[]): MeterStatus {
  return statuses.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok');
}

/** "2026-12-06" for a time in ms (UTC). */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The UTC day `n` days before `day`. */
export function dayMinus(day: string, n: number): string {
  return utcDay(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000);
}

function daysInMonth(day: string): number {
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
}

/**
 * Least-squares line through the points (x = day index); returns the day count from the last
 * point until the line reaches `target`. null when the line isn't rising, it's already there, or
 * there are too few points.
 */
export function daysUntil(values: readonly number[], target: number): number | null {
  const n = values.length;
  if (n < TREND_MIN_DAYS) return null;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((y, x) => {
    num += (x - meanX) * (y - meanY);
    den += (x - meanX) ** 2;
  });
  const slope = num / den;
  if (!(slope > 0)) return null;
  const now = meanY + slope * (n - 1 - meanX);
  if (now >= target) return null;
  return Math.ceil((target - now) / slope);
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function pct(value: number, limit: number): number {
  return (value / limit) * 100;
}

export type UsageInput = {
  plan: CloudflarePlan;
  now: number;
  /** Daily numbers, any order; today's may be partial. */
  days: readonly UsageDay[];
};

/** Builds the meters from the daily numbers (PRD §7.10). */
export function buildUsageReport({ plan, now, days }: UsageInput): UsageReport {
  const limits = PLAN_LIMITS[plan];
  const today = utcDay(now);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const get = (day: string, m: UsageMetric): number | null => byDay.get(day)?.[m] ?? null;
  const lastDays = (n: number, from = 0) =>
    Array.from({ length: n }, (_, i) => dayMinus(today, n - 1 - i + from));
  const historyOf = (m: UsageMetric) =>
    lastDays(HISTORY_DAYS).map((day) => ({ day, value: get(day, m) }));
  /** The guest / registered split of a meter (D-215); null on a day it wasn't counted. */
  const SPLIT_METRICS = {
    requests: ['requestsGuest', 'requestsRegistered'],
    errors: ['serverErrorsGuest', 'serverErrorsRegistered'],
  } as const;
  const splitOn = (day: string, of: keyof typeof SPLIT_METRICS): UsageSplit | null => {
    const [g, r] = SPLIT_METRICS[of];
    const guest = get(day, g);
    const registered = get(day, r);
    return guest === null && registered === null
      ? null
      : { guest: guest ?? 0, registered: registered ?? 0 };
  };
  /** The split summed over days; null when none of them was counted. */
  const splitOver = (days: readonly string[], of: keyof typeof SPLIT_METRICS): UsageSplit | null =>
    days.reduce<UsageSplit | null>((sum, day) => {
      const d = splitOn(day, of);
      if (d === null) return sum;
      return {
        guest: (sum?.guest ?? 0) + d.guest,
        registered: (sum?.registered ?? 0) + d.registered,
      };
    }, null);
  const withSplit = <H extends { day: string }>(history: H[], of: keyof typeof SPLIT_METRICS) =>
    history.map((h) => ({ ...h, split: splitOn(h.day, of) }));
  /** Full days before today with a value, oldest first (for trends and baselines). */
  const fullDays = (m: UsageMetric, n: number) =>
    lastDays(n, 1)
      .map((day) => get(day, m))
      .filter((v): v is number => v !== null);
  const hoursToday = (now - Date.parse(`${today}T00:00:00Z`)) / 3_600_000;
  const dayOfMonth = Number(today.slice(8, 10));
  const monthDays = daysInMonth(today);
  /** The month so far, today included. */
  const monthSum = (m: UsageMetric) =>
    lastDays(dayOfMonth).reduce((sum, day) => sum + (get(day, m) ?? 0), 0);
  /** Days of the month passed, today counted by its hours. */
  const elapsedDays = dayOfMonth - 1 + Math.min(hoursToday, 24) / 24;

  const allowanceMeter = (id: 'requests' | 'rowsRead' | 'rowsWritten'): Meter => {
    const a = limits[id];
    const todayValue = get(today, id) ?? 0;
    const history = id === 'requests' ? withSplit(historyOf(id), 'requests') : historyOf(id);
    const series = fullDays(id, TREND_DAYS);
    if (a.period === 'day') {
      const percent = pct(todayValue, a.limit);
      const pacePercent =
        hoursToday >= PACE_MIN_HOURS ? pct(todayValue / (hoursToday / 24), a.limit) : null;
      const week = lastDays(7)
        .map((day) => ({ day, value: get(day, id) }))
        .filter((d): d is { day: string; value: number } => d.value !== null);
      const top = week.reduce<{ day: string; value: number } | null>(
        (best, d) => (best === null || d.value > best.value ? d : best),
        null,
      );
      return {
        id,
        status: worst(statusFor(percent), statusFor(pacePercent)),
        value: todayValue,
        limit: a.limit,
        period: 'day',
        percent,
        pacePercent,
        daysTo80: daysUntil(series, a.limit * 0.8),
        peak: top ? { day: top.day, percent: pct(top.value, a.limit) } : null,
        extraCost: null,
        detail: {},
        ...(id === 'requests' ? { split: splitOn(today, 'requests') } : {}),
        history,
      };
    }
    // Monthly allowance (Paid): month to date, projected to the month's end.
    const monthValue = monthSum(id);
    const projected = elapsedDays >= 1 ? (monthValue / elapsedDays) * monthDays : null;
    const percent = pct(monthValue, a.limit);
    const pacePercent = projected === null ? null : pct(projected, a.limit);
    const over = Math.max(0, (projected ?? monthValue) - a.limit);
    return {
      id,
      status: worst(statusFor(percent), statusFor(pacePercent)),
      value: monthValue,
      limit: a.limit,
      period: 'month',
      percent,
      pacePercent,
      daysTo80: daysUntil(series, (a.limit / monthDays) * 0.8),
      peak: null,
      extraCost: over * (a.overagePerUnit ?? 0),
      detail: {},
      ...(id === 'requests' ? { split: splitOver(lastDays(dayOfMonth), 'requests') } : {}),
      history,
    };
  };

  const sizeHistory = historyOf('dbSizeBytes');
  const size =
    get(today, 'dbSizeBytes') ??
    [...sizeHistory].reverse().find((d) => d.value !== null)?.value ??
    0;
  const sizePercent = pct(size, limits.dbSizeBytes);
  const storageOver =
    limits.storageIncludedBytes !== undefined
      ? Math.max(0, size - limits.storageIncludedBytes)
      : null;
  const dbSize: Meter = {
    id: 'dbSize',
    status: statusFor(sizePercent),
    value: size,
    limit: limits.dbSizeBytes,
    period: 'now',
    percent: sizePercent,
    pacePercent: null,
    daysTo80: daysUntil([...fullDays('dbSizeBytes', TREND_DAYS), size], limits.dbSizeBytes * 0.8),
    peak: null,
    extraCost: storageOver === null ? null : (storageOver / GB) * (limits.storagePerGbMonth ?? 0),
    detail: {},
    history: sizeHistory,
  };

  // CPU: the alarm is a request stopped for the CPU limit (REVISITED-ISSUES #17); the typical and
  // slowest-1% times are information only.
  const stopped = lastDays(CPU_WINDOW_DAYS).reduce(
    (sum, day) => sum + (get(day, 'cpuStopped') ?? 0),
    0,
  );
  const cpuMonth = monthSum('cpuMs');
  const cpuProjected = elapsedDays >= 1 ? (cpuMonth / elapsedDays) * monthDays : cpuMonth;
  const cpu: Meter = {
    id: 'cpu',
    status: stopped > 0 ? 'danger' : 'ok',
    value: stopped,
    limit: null,
    period: 'week',
    percent: null,
    pacePercent: null,
    daysTo80: null,
    peak: null,
    extraCost:
      limits.cpuMsIncluded !== undefined
        ? (Math.max(0, cpuProjected - limits.cpuMsIncluded) / 1_000_000) *
          (limits.cpuPerMillionMs ?? 0)
        : null,
    detail: {
      limitMs: limits.cpuPerRequestMs,
      p50Ms: get(today, 'cpuP50Ms'),
      p99Ms: get(today, 'cpuP99Ms'),
    },
    history: historyOf('cpuStopped'),
  };

  // Database response time: judged against its own typical value (the "one cashier" line).
  const dbNow = get(today, 'dbTimeP95Ms');
  const typical = median(fullDays('dbTimeP95Ms', TREND_DAYS));
  const enough = fullDays('dbTimeP95Ms', TREND_DAYS).length >= TREND_MIN_DAYS;
  let dbStatus: MeterStatus = 'ok';
  if (dbNow !== null && typical !== null && enough) {
    if (dbNow >= Math.max(typical * DB_TIME_DANGER.factor, DB_TIME_DANGER.floorMs)) {
      dbStatus = 'danger';
    } else if (dbNow >= Math.max(typical * DB_TIME_WARN.factor, DB_TIME_WARN.floorMs)) {
      dbStatus = 'warn';
    }
  }
  const dbTime: Meter = {
    id: 'dbTime',
    status: dbStatus,
    value: dbNow ?? 0,
    limit: null,
    period: 'now',
    percent: null,
    pacePercent: null,
    daysTo80: null,
    peak: null,
    extraCost: null,
    detail: { typicalMs: typical },
    history: historyOf('dbTimeP95Ms'),
  };

  // Errors: the app's own 500s plus Cloudflare's failures, today against a typical day.
  const errorsOn = (day: string): number | null => {
    const a = get(day, 'serverErrors');
    const b = get(day, 'cfErrors');
    return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  };
  const errorsNow = errorsOn(today) ?? 0;
  const errorsTypical =
    median(
      lastDays(TREND_DAYS, 1)
        .map(errorsOn)
        .filter((v): v is number => v !== null),
    ) ?? 0;
  const errorsStatus: MeterStatus =
    errorsNow >= Math.max(errorsTypical * ERRORS_DANGER.factor, ERRORS_DANGER.floor)
      ? 'danger'
      : errorsNow >= Math.max(errorsTypical * ERRORS_WARN.factor, ERRORS_WARN.floor)
        ? 'warn'
        : 'ok';
  const errors: Meter = {
    id: 'errors',
    status: errorsStatus,
    value: errorsNow,
    limit: null,
    period: 'day',
    percent: null,
    pacePercent: null,
    daysTo80: null,
    peak: null,
    extraCost: null,
    detail: {
      typical: errorsTypical,
      server: get(today, 'serverErrors'),
      cloudflare: get(today, 'cfErrors'),
    },
    split: splitOn(today, 'errors'),
    history: withSplit(
      lastDays(HISTORY_DAYS).map((day) => ({ day, value: errorsOn(day) })),
      'errors',
    ),
  };

  const meters = [
    allowanceMeter('requests'),
    allowanceMeter('rowsRead'),
    allowanceMeter('rowsWritten'),
    dbSize,
    cpu,
    dbTime,
    errors,
  ];
  const head = meters.reduce((best, m) => {
    const rank = RANK[m.status] - RANK[best.status];
    if (rank !== 0) return rank > 0 ? m : best;
    return (m.percent ?? -1) > (best.percent ?? -1) ? m : best;
  });
  const costs = meters.map((m) => m.extraCost).filter((c): c is number => c !== null);
  return {
    plan,
    meters,
    headline: head.id,
    status: head.status,
    extraCost: plan === 'paid' ? costs.reduce((a, b) => a + b, 0) : null,
  };
}
