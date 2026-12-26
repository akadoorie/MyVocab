import { useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { dateLocale, strings } from '../strings';
import { ApiError } from './api';

/**
 * The free plan's daily database limit is used up (D-304): the server answers 503 DAILY_LIMIT
 * until 00:00 UTC. Retrying before then can't help, so pages say when it works again instead.
 */
export function isDailyLimit(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === 'DAILY_LIMIT';
}

/** When it works again (ms): the server's `resetsAt`, else the next 00:00 UTC. */
export function dailyLimitResetsAt(error: ApiError, now = Date.now()): number {
  const sent = (error.details as { resetsAt?: unknown } | undefined)?.resetsAt;
  if (typeof sent === 'number' && Number.isFinite(sent) && sent > now) return sent;
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** When it works again, as a time of day in this device's zone ("02:00"). */
export function dailyLimitTime(error: ApiError, locale = dateLocale(), now = Date.now()): string {
  return new Date(dailyLimitResetsAt(error, now)).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Which limit: the day's row reads (the usual one) or writes. */
export function dailyLimitKind(error: ApiError): 'reads' | 'writes' {
  return (error.details as { limit?: unknown } | undefined)?.limit === 'writes'
    ? 'writes'
    : 'reads';
}

/** "FlipGloss has reached today's limit. It will work again at 02:00.", in this device's time. */
export function dailyLimitText(error: ApiError, now = Date.now()): string {
  return strings.setup.dailyLimit(dailyLimitTime(error, dateLocale(), now));
}

/**
 * The daily-limit error of any query on this page, or null: the admin's banner shows while one
 * is there (each failed page also says it under its own title).
 */
export function useDailyLimitError(): ApiError | null {
  const cache = useQueryClient().getQueryCache();
  return useSyncExternalStore(
    (onChange) => cache.subscribe(onChange),
    () => {
      const error = cache.getAll().find((q) => isDailyLimit(q.state.error))?.state.error;
      return isDailyLimit(error) ? error : null;
    },
  );
}

/** The daily-limit text when that is the error, else the fallback. */
export function failureText(error: unknown, fallback: string): string {
  return isDailyLimit(error) ? dailyLimitText(error) : fallback;
}
