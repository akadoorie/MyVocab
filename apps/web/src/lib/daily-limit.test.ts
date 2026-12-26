import { afterEach, describe, expect, it } from 'vitest';
import { activateLocale } from '../strings';
import { ApiError } from './api';
import { dailyLimitResetsAt, dailyLimitText, failureText, isDailyLimit } from './daily-limit';

/** The daily database limit's message (D-304). */

const limit = (details?: unknown) =>
  new ApiError(503, 'DAILY_LIMIT', 'Today’s database limit is used up.', details);

afterEach(() => activateLocale('en'));

describe('the daily database limit (D-304)', () => {
  it('is only the DAILY_LIMIT answer', () => {
    expect(isDailyLimit(limit())).toBe(true);
    expect(isDailyLimit(new ApiError(500, 'INTERNAL', 'x'))).toBe(false);
    expect(isDailyLimit(new Error('x'))).toBe(false);
    expect(failureText(new ApiError(500, 'INTERNAL', 'x'), 'Something went wrong.')).toBe(
      'Something went wrong.',
    );
  });

  it('works again at the time the server sent, else at the next 00:00 UTC', () => {
    const now = Date.UTC(2026, 11, 24, 23, 10);
    expect(dailyLimitResetsAt(limit({ resetsAt: Date.UTC(2026, 11, 25) }), now)).toBe(
      Date.UTC(2026, 11, 25),
    );
    expect(dailyLimitResetsAt(limit(), now)).toBe(Date.UTC(2026, 11, 25));
    // A time already past isn't believed.
    expect(dailyLimitResetsAt(limit({ resetsAt: now - 1 }), now)).toBe(Date.UTC(2026, 11, 25));
  });

  it('says it in the page language, with the time in this device’s zone', () => {
    const resetsAt = Date.now() + 60 * 60_000;
    const enTime = new Date(resetsAt).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(dailyLimitText(limit({ resetsAt }))).toBe(
      `FlipGloss has reached today’s limit. It will work again at ${enTime}.`,
    );
    activateLocale('he');
    const heTime = new Date(resetsAt).toLocaleTimeString('he-IL', {
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(dailyLimitText(limit({ resetsAt }))).toBe(
      `הגענו למגבלה היומית של FlipGloss. אפשר יהיה להמשיך ב־${heTime}.`,
    );
  });
});
