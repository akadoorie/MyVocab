import { env } from 'cloudflare:test';
import { errorResponseSchema } from '@myvocab/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src';
import { createApp } from '../src/app';
import { dailyLimitOf } from '../src/lib/daily-limit';
import { nextUtcMidnight } from '../src/middleware/errors';

/**
 * The free plan's daily database limit (D-304): once the day's reads (or writes) are used up,
 * D1 refuses every query until 00:00 UTC. The log says so and the caller gets 503 DAILY_LIMIT.
 */

/** Cloudflare's wording (D1 docs, "Debug D1"); Drizzle wraps it in an error that holds the SQL. */
const READ_LIMIT =
  "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.";
const WRITE_LIMIT = 'D1_ERROR: Your account has reached its daily D1 Free tier row write limit.';
const wrapped = (message: string) =>
  new Error('Failed query: SELECT secret_column FROM terms WHERE text = ?', {
    cause: new Error(message),
  });

/** A database that refuses every query, as D1 does once the limit is used up. */
function refusingDb(message: string): D1Database {
  const refuse = () => {
    throw new Error(message);
  };
  const statement = { bind: () => statement, all: refuse, first: refuse, run: refuse, raw: refuse };
  return { prepare: () => statement, batch: refuse, exec: refuse, dump: refuse } as never;
}

const logged = () => {
  const lines: string[] = [];
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => lines.push(String(line)));
  return lines;
};

afterEach(() => vi.restoreAllMocks());

describe('the daily database limit (D-304)', () => {
  it('is recognised in the error or its cause; any other error is not', () => {
    expect(dailyLimitOf(new Error(READ_LIMIT))).toBe('reads');
    expect(dailyLimitOf(wrapped(READ_LIMIT))).toBe('reads');
    expect(dailyLimitOf(wrapped(WRITE_LIMIT))).toBe('writes');
    // Another wording of the same refusal.
    expect(dailyLimitOf(new Error('D1_ERROR: free tier daily limit exceeded'))).toBe('reads');
    expect(dailyLimitOf(new Error('D1_ERROR: no such column: x'))).toBeNull();
    expect(dailyLimitOf(new Error('rate limit'))).toBeNull();
    expect(dailyLimitOf(undefined)).toBeNull();
  });

  it('a request: 503 DAILY_LIMIT with when it resets, and a log line that says why, without the SQL', async () => {
    const lines = logged();
    const res = await createApp().request(
      '/api/home',
      { headers: { 'cf-ray': 'abc123' } },
      { ...env, DB: refusingDb(READ_LIMIT) },
    );
    expect(res.status).toBe(503);
    const { error } = errorResponseSchema.parse(await res.json());
    expect(error.code).toBe('DAILY_LIMIT');
    expect(error.details).toEqual({ limit: 'reads', resetsAt: nextUtcMidnight(Date.now()) });
    const line = JSON.parse(lines.find((l) => l.includes('Database refused'))!) as Record<
      string,
      unknown
    >;
    expect(line).toMatchObject({
      level: 'error',
      msg: "Database refused: the free plan's daily row read limit is used up (it resets at 00:00 UTC)",
      cause: 'd1_daily_read_limit',
      path: '/api/home',
      requestId: 'abc123',
    });
    expect(lines.join('\n')).not.toMatch(/SELECT|secret_column|Upgrade/);
  });

  it('the hourly job: its log line says the limit stopped it', async () => {
    const lines = logged();
    const waits: Promise<unknown>[] = [];
    await worker.scheduled!({} as ScheduledController, { ...env, DB: refusingDb(WRITE_LIMIT) }, {
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    } as unknown as ExecutionContext);
    await Promise.all(waits);
    const line = JSON.parse(lines.find((l) => l.includes('Hourly job'))!) as Record<
      string,
      unknown
    >;
    expect(line).toMatchObject({
      level: 'error',
      msg: "Hourly job: Database refused: the free plan's daily row write limit is used up (it resets at 00:00 UTC)",
      cause: 'd1_daily_write_limit',
    });
  });

  it('resets at the next 00:00 UTC', () => {
    expect(nextUtcMidnight(Date.UTC(2026, 11, 24, 23, 30))).toBe(Date.UTC(2026, 11, 25));
    expect(nextUtcMidnight(Date.UTC(2026, 11, 31, 0, 0))).toBe(Date.UTC(2027, 0, 1));
  });
});
