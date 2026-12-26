/**
 * The free plan's daily database limit (D-304). Once the day's row reads or writes are used up,
 * Cloudflare refuses every D1 query until 00:00 UTC, with a message such as "Your account has
 * exceeded D1's free tier daily row read limit…". The message is only matched, never logged or
 * sent on: a D1 error can carry the SQL. Drizzle wraps the D1 error, so its causes are searched too.
 */
export type DailyLimit = 'reads' | 'writes';

const READS = /daily\s+row\s+read\s+limit/i;
const WRITES = /daily\s+row\s+write\s+limit/i;
/** Any other wording of the same refusal: a daily or free-tier limit in a D1 error. */
const OTHER = /D1_ERROR[\s\S]*\b(?:daily|free tier)\b[\s\S]*\blimit\b/i;

/** Which daily limit refused this error's query, or null when it is any other error. */
export function dailyLimitOf(error: unknown): DailyLimit | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const message = current instanceof Error ? current.message : String(current);
    if (READS.test(message)) return 'reads';
    if (WRITES.test(message)) return 'writes';
    if (OTHER.test(message)) return /write/i.test(message) ? 'writes' : 'reads';
    current = current instanceof Error ? current.cause : undefined;
  }
  return null;
}

/** The log line's text: what happened and when it ends, for the Logs page. */
export function dailyLimitLogMessage(limit: DailyLimit): string {
  return `Database refused: the free plan's daily row ${limit === 'reads' ? 'read' : 'write'} limit is used up (it resets at 00:00 UTC)`;
}

/**
 * Fields to add to an error's log line when the daily limit caused it: the reason in words and a
 * fixed tag, so the Logs page says why instead of only the error's name.
 */
export function dailyLimitFields(error: unknown): { reason?: string; cause?: string } {
  const limit = dailyLimitOf(error);
  if (!limit) return {};
  return {
    reason: dailyLimitLogMessage(limit),
    cause: `d1_daily_${limit === 'reads' ? 'read' : 'write'}_limit`,
  };
}
