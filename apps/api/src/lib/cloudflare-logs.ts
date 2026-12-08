import type { LogEntry, LogRange } from '@myvocab/contracts';

/**
 * Cloudflare's Worker logs (PRD §7.13, D-216), read back through the Workers Observability query
 * API with the analytics token, which then needs "Workers Observability: Read" as well. Read-only;
 * nothing is written anywhere. Filters are built here from fixed keys, so the search can't change
 * the query. Only fields without content leave this module (no IP, browser, country, query string
 * or body). Errors carry no token and no account id.
 */
export interface WorkerLogs {
  query(q: LogQuery): Promise<{ entries: LogEntry[]; truncated: boolean }>;
}

export type LogQuery =
  | { range: LogRange; problems: boolean; ray?: undefined }
  | { ray: string; range?: undefined; problems?: undefined };

/** What one Cloudflare call asks for: a list, a request line by its ray, or requests' lines. */
type Where = { range: LogRange; problems: boolean } | { rayId: string } | { requestIds: string[] };

/** Lines per page: enough for a few days of problems, small enough to read. */
export const LOG_LIMIT = 200;
/** The Worker's name (wrangler.jsonc): the account may run others. */
export const SCRIPT_NAME = 'myvocab';

const RANGE_MS: Record<LogRange, number> = {
  '1h': 60 * 60_000,
  '24h': 24 * 60 * 60_000,
  // Cloudflare's window (Free plan); a ray search looks this far back too.
  '3d': 3 * 24 * 60 * 60_000,
};
const TIMEOUT_MS = 10_000;

type Filter =
  | { key: string; operation: string; type: 'string' | 'number'; value?: string | number }
  | { kind: 'group'; filterCombination: 'and' | 'or'; filters: Filter[] };

const leaf = (
  key: string,
  operation: string,
  type: 'string' | 'number',
  value?: string | number,
): Filter => ({ key, operation, type, ...(value === undefined ? {} : { value }) });

/** "8F3A1B2C4D5E6F70-TLV" → "8f3a1b2c4d5e6f70": Cloudflare logs the ray without its data centre. */
export function rayKey(ray: string): string {
  return ray.trim().split('-')[0]!.toLowerCase();
}

/**
 * The request body for one call. Exported for tests. Field names are the ones Cloudflare fills in
 * (checked against live logs, 2026-12-08): the status is only under `$workers.event.response`, the
 * cf-ray is `$metadata.rayId` (request lines only), and `$metadata.requestId` ties a request to the
 * lines the app wrote while handling it.
 */
export function buildQuery(where: Where, now: number) {
  const filters: Filter[] = [leaf('$metadata.service', 'eq', 'string', SCRIPT_NAME)];
  let span = RANGE_MS['3d'];
  if ('rayId' in where) {
    filters.push(leaf('$metadata.rayId', 'eq', 'string', where.rayId));
  } else if ('requestIds' in where) {
    filters.push({
      kind: 'group',
      filterCombination: 'or',
      filters: where.requestIds.map((id) => leaf('$metadata.requestId', 'eq', 'string', id)),
    });
  } else {
    span = RANGE_MS[where.range];
    if (where.problems) {
      filters.push({
        kind: 'group',
        filterCombination: 'or',
        filters: [
          leaf('$workers.event.response.status', 'gte', 'number', 500),
          leaf('$metadata.level', 'eq', 'string', 'error'),
          leaf('$metadata.error', 'exists', 'string'),
          // Stopped (CPU, an exception…); "canceled" is only the visitor leaving early.
          {
            kind: 'group',
            filterCombination: 'and',
            filters: [
              leaf('$workers.outcome', 'neq', 'string', 'ok'),
              leaf('$workers.outcome', 'neq', 'string', 'canceled'),
            ],
          },
        ],
      });
    }
  }
  return {
    // Cloudflare needs an id; with `parameters` it runs this query instead of a saved one.
    queryId: 'admin-logs',
    view: 'events',
    timeframe: { from: now - span, to: now },
    // One more than shown: says whether there were more.
    limit: LOG_LIMIT + 1,
    parameters: { filterCombination: 'and', filters },
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

/** "https://host/api/x?y=1" → "/api/x": the query string can hold what a person typed. */
export function pathOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url, 'https://x.invalid').pathname.slice(0, 300);
  } catch {
    return null;
  }
}

/**
 * One raw event → a log line with the allowed fields only. Exported for tests.
 * - A request line (`cf-worker-event`): method, path, status, outcome, duration, its ray. Its
 *   message (the full URL) and `source` (IP, browser, headers) are dropped.
 * - A line the app wrote (`cf-worker`): its own JSON from `source` (content-free by rule, PRD §14),
 *   and the ray of the request it belongs to (from `rays`, or the `requestId` it logged itself).
 */
export function toEntry(raw: unknown, rays: ReadonlyMap<string, string> = new Map()): LogEntry {
  const e = obj(raw);
  const meta = obj(e.$metadata);
  const workers = obj(e.$workers);
  const event = obj(workers.event);
  const request = obj(event.request);
  const response = obj(event.response);
  const isRequestLine = str(meta.type) === 'cf-worker-event';
  const source = e.source;
  const own = source && typeof source === 'object' ? JSON.stringify(source) : (str(source) ?? null);
  const message = isRequestLine ? null : (own ?? str(meta.message) ?? str(meta.error));
  const loggedRay = str(obj(source).requestId);
  const requestId = str(meta.requestId);
  return {
    at: num(e.timestamp) ?? 0,
    trigger: str(workers.eventType),
    method: str(request.method),
    path: pathOf(str(request.url)),
    status: num(response.status),
    outcome: str(workers.outcome),
    level: isRequestLine ? null : str(meta.level),
    message: message ? message.slice(0, 2000) : null,
    durationMs: num(workers.wallTimeMs),
    ray:
      str(meta.rayId) ??
      (requestId ? rays.get(requestId) : undefined) ??
      (loggedRay ? rayKey(loggedRay) : null),
  };
}

export class CloudflareWorkerLogs implements WorkerLogs {
  constructor(
    private readonly accountId: string,
    private readonly token: string,
    // Called through a wrapper: Workers refuse `fetch` called as another object's method.
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
    private readonly now: () => number = Date.now,
  ) {}

  async query(q: LogQuery): Promise<{ entries: LogEntry[]; truncated: boolean }> {
    let raw: unknown[];
    if (q.ray !== undefined) {
      // Two steps: the request line by its ray, then every line of that request.
      const lines = await this.run({ rayId: rayKey(q.ray) });
      const ids = [
        ...new Set(lines.map((e) => str(obj(obj(e).$metadata).requestId)).filter(Boolean)),
      ].slice(0, 5) as string[];
      raw = ids.length ? await this.run({ requestIds: ids }) : lines;
    } else {
      raw = await this.run(q);
    }
    // Request lines carry the ray; the app's own lines get it through their request id.
    const rays = new Map<string, string>();
    for (const e of raw) {
      const meta = obj(obj(e).$metadata);
      const id = str(meta.requestId);
      const ray = str(meta.rayId);
      if (id && ray) rays.set(id, ray);
    }
    const entries = raw
      .map((e) => toEntry(e, rays))
      .sort((a, b) => b.at - a.at)
      .slice(0, LOG_LIMIT);
    return { entries, truncated: raw.length > LOG_LIMIT };
  }

  private async run(where: Where): Promise<unknown[]> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/workers/observability/telemetry/query`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildQuery(where, this.now())),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`logs request failed: ${(error as Error).name}`, { cause: error });
    }
    if (!res.ok) throw new Error(`logs: HTTP ${res.status}`);
    const body = obj(await res.json().catch(() => null));
    if (body.success !== true) throw new Error('logs: refused');
    const events = obj(obj(body.result).events).events;
    return Array.isArray(events) ? events : [];
  }
}
