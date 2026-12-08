/**
 * Events the app counts without writing to D1 (PRD §7.10, §7.11, D-192): Workers Analytics Engine
 * data points, one per event, carrying only the event's name (no IP, no user id, no content). An
 * error storm or a flood of failed bot checks can't burn the database's write budget, and PRD §11.2
 * rule 4 (an unverified request writes nothing to D1) holds. Read back per UTC day through
 * Cloudflare's SQL API with the analytics token.
 */
export const APP_EVENTS = [
  /** One per API call by a guest or a registered learner (labelled, D-215); not admin or system. */
  'request',
  'server_error',
  'signin_error',
  'signin_refused',
  'botcheck_failed',
] as const;
export type AppEvent = (typeof APP_EVENTS)[number];

/** The dataset's name (wrangler.jsonc `analytics_engine_datasets`). */
export const EVENTS_DATASET = 'myvocab_events';

/**
 * Who a request came from, for the Usage page's split (D-215): a guest or a registered learner.
 * `other` is everything else (admin screens, the backup reports, tests); only its errors are counted.
 */
export const AUDIENCES = ['guest', 'registered'] as const;
export type Audience = (typeof AUDIENCES)[number];

/**
 * Writes one data point; never throws (counting must not break a request). The audience is a label
 * only (guest or registered), never who the person is.
 */
export function recordEvent(
  dataset: AnalyticsEngineDataset | undefined,
  event: AppEvent,
  audience?: Audience | 'other',
): void {
  try {
    dataset?.writeDataPoint({ blobs: audience ? [event, audience] : [event], indexes: [event] });
  } catch {
    // A full dataset or a missing binding only loses a count.
  }
}

/**
 * One data point per API call (D-215, D-218): who (guest, registered or other: admin screens,
 * backup reports, tests), the route pattern ("GET /api/terms/:id", never the real path), how long
 * it took, and the burst limit that refused it, if one did. No IP, no user id, no content. The
 * guest/registered split reads blob2 as before; the Usage page's details read blob3, blob4 and
 * double1. Never throws.
 */
export function recordRequest(
  dataset: AnalyticsEngineDataset | undefined,
  call: { audience: Audience | 'other'; route: string; durationMs: number; rule?: string | null },
): void {
  try {
    dataset?.writeDataPoint({
      blobs: ['request', call.audience, call.route.slice(0, 200), call.rule ?? ''],
      doubles: [Math.max(0, call.durationMs)],
      indexes: ['request'],
    });
  } catch {
    // A full dataset or a missing binding only loses a count.
  }
}

export type EventDay = { day: string } & Partial<Record<AppEvent, number>> & {
    /** The same counts by audience, for events that carry one. */
    split?: Partial<Record<AppEvent, Partial<Record<Audience, number>>>>;
  };

export interface EventCounts {
  /** Counts per UTC day from `since` to `until` (inclusive, "YYYY-MM-DD"), days with events only. */
  daily(since: string, until: string): Promise<EventDay[]>;
}

const ENDPOINT = (account: string) =>
  `https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CloudflareEventCounts implements EventCounts {
  constructor(
    private readonly accountId: string,
    private readonly token: string,
    // Called through a wrapper: Workers refuse `fetch` called as another object's method.
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async daily(since: string, until: string): Promise<EventDay[]> {
    if (!DAY.test(since) || !DAY.test(until)) throw new Error('events: bad day');
    // Days are checked above, so they can't change the query. _sample_interval undoes sampling.
    const query =
      `SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob1 AS event, ` +
      `blob2 AS audience, ` +
      `SUM(_sample_interval) AS n FROM ${EVENTS_DATASET} ` +
      `WHERE timestamp >= toDateTime('${since} 00:00:00') ` +
      `AND timestamp < toDateTime('${until} 00:00:00') + INTERVAL '1' DAY ` +
      `GROUP BY day, event, audience FORMAT JSON`;
    let res: Response;
    try {
      res = await this.fetcher(ENDPOINT(this.accountId), {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: query,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new Error(`events request failed: ${(error as Error).name}`, { cause: error });
    }
    if (!res.ok) throw new Error(`events: HTTP ${res.status}`);
    const body = (await res.json().catch(() => null)) as {
      data?: { day: string; event: string; audience?: string; n: number | string }[];
    } | null;
    const days = new Map<string, EventDay>();
    const known = new Set<string>(APP_EVENTS);
    const audiences = new Set<string>(AUDIENCES);
    for (const r of body?.data ?? []) {
      if (!known.has(r.event)) continue;
      const day = String(r.day).slice(0, 10);
      const event = r.event as AppEvent;
      const n = Number(r.n);
      const entry = days.get(day) ?? days.set(day, { day }).get(day)!;
      entry[event] = (entry[event] ?? 0) + n;
      if (r.audience && audiences.has(r.audience)) {
        const split = (entry.split ??= {});
        const byAudience = (split[event] ??= {});
        byAudience[r.audience as Audience] = (byAudience[r.audience as Audience] ?? 0) + n;
      }
    }
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  }
}
