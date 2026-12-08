import { describe, expect, it } from 'vitest';
import {
  buildUsageReport,
  dayMinus,
  daysUntil,
  PLAN_LIMITS,
  statusFor,
  type UsageDay,
} from './meters';

const NOON = Date.parse('2026-12-10T12:00:00Z');
const TODAY = '2026-12-10';

/** `n` full days before today, oldest first, each built by `f(i)` (i = 0 is the oldest). */
function past(n: number, f: (i: number) => Omit<UsageDay, 'day'>): UsageDay[] {
  return Array.from({ length: n }, (_, i) => ({ day: dayMinus(TODAY, n - i), ...f(i) }));
}

const meter = (r: ReturnType<typeof buildUsageReport>, id: string) =>
  r.meters.find((m) => m.id === id)!;

describe('statusFor', () => {
  it('is ok below 70%, amber from 70%, red from 90%', () => {
    expect(statusFor(null)).toBe('ok');
    expect(statusFor(69.9)).toBe('ok');
    expect(statusFor(70)).toBe('warn');
    expect(statusFor(90)).toBe('danger');
  });
});

describe('daysUntil', () => {
  it('needs at least 7 points', () => {
    expect(daysUntil([1, 2, 3, 4, 5, 6], 100)).toBeNull();
  });
  it('is null when flat, falling or already there', () => {
    expect(daysUntil([5, 5, 5, 5, 5, 5, 5], 100)).toBeNull();
    expect(daysUntil([9, 8, 7, 6, 5, 4, 3], 100)).toBeNull();
    expect(daysUntil([100, 101, 102, 103, 104, 105, 106], 100)).toBeNull();
  });
  it('counts the days until a rising line reaches the target', () => {
    // 10, 20, … 70: +10 a day, at 70 now → 80 tomorrow.
    expect(daysUntil([10, 20, 30, 40, 50, 60, 70], 80)).toBe(1);
    expect(daysUntil([10, 20, 30, 40, 50, 60, 70], 175)).toBe(11);
  });
});

describe('buildUsageReport (Free plan)', () => {
  it('shows today against the daily limit, with the pace to midnight', () => {
    const r = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [{ day: TODAY, requests: 30_000 }],
    });
    const m = meter(r, 'requests');
    expect(m).toMatchObject({ value: 30_000, limit: 100_000, period: 'day', percent: 30 });
    // Half the day gone → 60,000 by midnight.
    expect(m.pacePercent).toBeCloseTo(60);
    expect(m.status).toBe('ok');
  });

  it('turns amber when the pace, not yet the value, passes 70%', () => {
    const r = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [{ day: TODAY, requests: 40_000 }],
    });
    expect(meter(r, 'requests').status).toBe('warn');
    expect(r).toMatchObject({ headline: 'requests', status: 'warn' });
  });

  it('shows no pace in the first two hours of the UTC day', () => {
    const early = Date.parse('2026-12-10T01:30:00Z');
    const r = buildUsageReport({
      plan: 'free',
      now: early,
      days: [{ day: TODAY, requests: 9_000 }],
    });
    expect(meter(r, 'requests').pacePercent).toBeNull();
    expect(meter(r, 'requests').status).toBe('ok');
  });

  it('reports the busiest of the last 7 days and the trend', () => {
    const days = [
      ...past(10, (i) => ({ requests: 1_000 * (i + 1) })),
      { day: TODAY, requests: 500 },
    ];
    const m = meter(buildUsageReport({ plan: 'free', now: NOON, days }), 'requests');
    expect(m.peak).toEqual({ day: dayMinus(TODAY, 1), percent: 10 });
    // +1,000 a day from 10,000 → 80,000 in 70 days.
    expect(m.daysTo80).toBe(70);
    expect(m.history).toHaveLength(30);
    expect(m.history.at(-1)).toEqual({ day: TODAY, value: 500, split: null });
  });

  it('measures the database size against one database limit', () => {
    const r = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [{ day: TODAY, dbSizeBytes: 460_000_000 }],
    });
    expect(meter(r, 'dbSize')).toMatchObject({ percent: 92, status: 'danger', extraCost: null });
    expect(r.headline).toBe('dbSize');
  });

  it('keeps the last known size when today has none yet', () => {
    const days = [{ day: dayMinus(TODAY, 1), dbSizeBytes: 1_500_000 }];
    expect(meter(buildUsageReport({ plan: 'free', now: NOON, days }), 'dbSize').value).toBe(
      1_500_000,
    );
  });

  it('CPU: red at the first stopped request in 7 days, the times are information only', () => {
    const quiet = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [{ day: TODAY, cpuP50Ms: 10.6, cpuP99Ms: 87, cpuStopped: 0 }],
    });
    expect(meter(quiet, 'cpu')).toMatchObject({
      status: 'ok',
      value: 0,
      detail: { limitMs: 10, p50Ms: 10.6, p99Ms: 87 },
    });
    const stopped = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [{ day: dayMinus(TODAY, 3), cpuStopped: 1 }],
    });
    expect(meter(stopped, 'cpu')).toMatchObject({ status: 'danger', value: 1 });
    expect(stopped).toMatchObject({ headline: 'cpu', status: 'danger' });
  });

  it('database response time: judged against its typical value, with floors', () => {
    const base = past(10, () => ({ dbTimeP95Ms: 1 }));
    const at = (ms: number) =>
      meter(
        buildUsageReport({
          plan: 'free',
          now: NOON,
          days: [...base, { day: TODAY, dbTimeP95Ms: ms }],
        }),
        'dbTime',
      );
    // 3× typical is 3 ms, but the floor is 10 ms.
    expect(at(5).status).toBe('ok');
    expect(at(12).status).toBe('warn');
    expect(at(60).status).toBe('danger');
    expect(at(1).detail).toEqual({ typicalMs: 1 });
  });

  it('database response time stays ok with under 7 days of history', () => {
    const r = buildUsageReport({
      plan: 'free',
      now: NOON,
      days: [...past(3, () => ({ dbTimeP95Ms: 1 })), { day: TODAY, dbTimeP95Ms: 500 }],
    });
    expect(meter(r, 'dbTime').status).toBe('ok');
  });

  it('with nothing measured, everything is ok and no cost is shown', () => {
    const r = buildUsageReport({ plan: 'free', now: NOON, days: [] });
    expect(r.status).toBe('ok');
    expect(r.extraCost).toBeNull();
    expect(r.meters.map((m) => m.id)).toEqual([
      'requests',
      'rowsRead',
      'rowsWritten',
      'dbSize',
      'cpu',
      'dbTime',
      'errors',
    ]);
  });

  it('server errors: the app’s 500s plus Cloudflare’s, against a typical day, with floors', () => {
    const base = past(10, () => ({ serverErrors: 1, cfErrors: 1 }));
    const at = (serverErrors: number, cfErrors = 0) =>
      meter(
        buildUsageReport({
          plan: 'free',
          now: NOON,
          days: [...base, { day: TODAY, serverErrors, cfErrors }],
        }),
        'errors',
      );
    // A typical day has 2: 3× is 6, 10× is 20.
    expect(at(4).status).toBe('ok');
    expect(at(5, 1).status).toBe('warn');
    expect(at(20).status).toBe('danger');
    expect(at(3, 2)).toMatchObject({ value: 5, detail: { typical: 2, server: 3, cloudflare: 2 } });
    // A quiet app: the floors (5, 20) still apply without history.
    const quiet = (n: number) =>
      meter(
        buildUsageReport({ plan: 'free', now: NOON, days: [{ day: TODAY, serverErrors: n }] }),
        'errors',
      ).status;
    expect([quiet(4), quiet(5), quiet(20)]).toEqual(['ok', 'warn', 'danger']);
  });
});

describe('the guest / registered split (D-215)', () => {
  it('requests and errors carry the split per day; a day before the labels has none', () => {
    const days: UsageDay[] = [
      { day: dayMinus(TODAY, 2), requests: 100, serverErrors: 2 },
      {
        day: dayMinus(TODAY, 1),
        requests: 200,
        requestsGuest: 120,
        requestsRegistered: 70,
        serverErrors: 3,
        cfErrors: 1,
        serverErrorsGuest: 2,
        serverErrorsRegistered: 0,
      },
      { day: TODAY, requests: 50, requestsGuest: 30, requestsRegistered: 15 },
    ];
    const r = buildUsageReport({ plan: 'free', now: NOON, days });
    const requests = meter(r, 'requests');
    expect(requests.split).toEqual({ guest: 30, registered: 15 });
    expect(requests.history.at(-2)?.split).toEqual({ guest: 120, registered: 70 });
    expect(requests.history.at(-3)?.split).toBeNull();
    const errors = meter(r, 'errors');
    expect(errors.history.at(-2)).toMatchObject({ value: 4, split: { guest: 2, registered: 0 } });
    // Meters without a split carry none.
    expect(meter(r, 'rowsRead').split).toBeUndefined();
    // The Paid plan's month: the counted days summed.
    const paid = meter(buildUsageReport({ plan: 'paid', now: NOON, days }), 'requests');
    expect(paid.split).toEqual({ guest: 150, registered: 85 });
  });
});

describe('buildUsageReport (Paid plan)', () => {
  it('counts the month so far against the monthly allowance and projects it', () => {
    // Dec 1–9 at 1M a day, today half done with 0.5M: 9.5M in 9.5 days → 31M by Dec 31.
    const days = [
      ...past(9, () => ({ requests: 1_000_000 })),
      { day: TODAY, requests: 500_000 },
      // November doesn't count.
      { day: '2026-11-30', requests: 5_000_000 },
    ];
    const m = meter(buildUsageReport({ plan: 'paid', now: NOON, days }), 'requests');
    expect(m).toMatchObject({ value: 9_500_000, limit: 10_000_000, period: 'month', peak: null });
    expect(m.pacePercent).toBeCloseTo(310);
    expect(m.status).toBe('danger');
    // 21M over the allowance at $0.30 per million.
    expect(m.extraCost).toBeCloseTo(6.3);
  });

  it('adds storage above 5 GB and CPU above 30M ms to the extra cost', () => {
    const days = [
      ...past(9, () => ({ cpuMs: 10_000_000 })),
      { day: TODAY, cpuMs: 5_000_000, dbSizeBytes: 6_000_000_000 },
    ];
    const r = buildUsageReport({ plan: 'paid', now: NOON, days });
    expect(meter(r, 'dbSize').extraCost).toBeCloseTo(0.75);
    // 95M ms in 9.5 days → 310M by month end; 280M over at $0.02 per million.
    expect(meter(r, 'cpu').extraCost).toBeCloseTo(5.6);
    expect(meter(r, 'cpu').detail.limitMs).toBe(PLAN_LIMITS.paid.cpuPerRequestMs);
    expect(r.extraCost).toBeCloseTo(6.35);
  });

  it('no projection on the first day of the month', () => {
    const first = Date.parse('2026-12-01T12:00:00Z');
    const r = buildUsageReport({
      plan: 'paid',
      now: first,
      days: [{ day: '2026-12-01', requests: 100 }],
    });
    expect(meter(r, 'requests').pacePercent).toBeNull();
    expect(meter(r, 'requests').extraCost).toBe(0);
  });
});
