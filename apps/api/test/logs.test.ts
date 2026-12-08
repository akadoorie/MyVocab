import { adminLogsSchema } from '@myvocab/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildQuery,
  CloudflareWorkerLogs,
  LOG_LIMIT,
  pathOf,
  rayKey,
  toEntry,
} from '../src/lib/cloudflare-logs';
import { LogsService } from '../src/services/logs-service';
import { authed, signIn } from './helpers';

const NOW = Date.UTC(2026, 11, 8, 12, 0);
const REQUEST_ID = '3effa3076da4bca042fa18f982011777';
const RAY = 'a66cbe7a5e9c9491';

/**
 * A request line as Cloudflare returns it (field names from live logs, 2026-12-08), with fields
 * that must never leave the client: IP, browser, country, the query string.
 */
function requestEvent(extra: Record<string, unknown> = {}) {
  return {
    dataset: 'cloudflare-workers',
    timestamp: NOW - 1000,
    source: { ip: '203.0.113.9', userAgent: 'Mozilla', country: 'IL' },
    $workers: {
      eventType: 'fetch',
      outcome: 'ok',
      wallTimeMs: 42,
      cpuTimeMs: 3,
      scriptName: 'myvocab',
      event: {
        request: {
          method: 'POST',
          url: 'https://app.example/api/me/known?text=secret',
          headers: { 'cf-connecting-ip': '203.0.113.9' },
        },
        path: '/api/me/known',
        response: { status: 500 },
      },
    },
    $metadata: {
      id: 'e1',
      service: 'myvocab',
      type: 'cf-worker-event',
      level: 'info',
      message: 'POST https://app.example/api/me/known?text=secret',
      requestId: REQUEST_ID,
      rayId: RAY,
      trigger: 'POST /api/me/known',
    },
    ...extra,
  };
}

/** A line the app wrote while handling that request: its JSON is in `source`, no ray of its own. */
const appLine = {
  dataset: 'cloudflare-workers',
  timestamp: NOW - 900,
  source: { level: 'error', msg: 'unhandled', name: 'TypeError', path: '/api/me/known' },
  $workers: { eventType: 'fetch', scriptName: 'myvocab' },
  $metadata: {
    id: 'e2',
    service: 'myvocab',
    type: 'cf-worker',
    level: 'error',
    message: 'unhandled',
    requestId: REQUEST_ID,
  },
};

function fake(responses: unknown[][], status = 200) {
  const calls: { url: string; body: ReturnType<typeof buildQuery>; auth: string | null }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body)),
      auth: new Headers(init?.headers).get('Authorization'),
    });
    const events = responses[calls.length - 1] ?? [];
    return Response.json({ success: status === 200, result: { events: { events } } }, { status });
  };
  return { calls, client: new CloudflareWorkerLogs('acct', 'tok', fetcher, () => NOW) };
}

describe('Worker logs client (D-216)', () => {
  it('a request line keeps only content-free fields: path without its query, no IP or browser', () => {
    const entry = toEntry(requestEvent());
    expect(entry).toEqual({
      at: NOW - 1000,
      trigger: 'fetch',
      method: 'POST',
      path: '/api/me/known',
      status: 500,
      outcome: 'ok',
      level: null,
      message: null,
      durationMs: 42,
      ray: RAY,
    });
    expect(JSON.stringify(entry)).not.toMatch(/203\.0\.113|Mozilla|IL|secret/);
  });

  it("the app's own line keeps its JSON and gets its request's ray", () => {
    expect(toEntry(appLine, new Map([[REQUEST_ID, RAY]]))).toMatchObject({
      level: 'error',
      message: JSON.stringify(appLine.source),
      ray: RAY,
    });
    // Without the request line, the cf-ray the app logged itself (with its data centre).
    const logged = { ...appLine, source: { ...appLine.source, requestId: 'A66CBE7A5E9C9491-TLV' } };
    expect(toEntry(logged).ray).toBe(RAY);
  });

  it('a malformed event becomes an empty line, not an error', () => {
    expect(toEntry(null)).toMatchObject({ at: 0, path: null, ray: null });
    expect(pathOf(null)).toBeNull();
    expect(rayKey(' A66CBE7A5E9C9491-TLV ')).toBe(RAY);
  });

  it('problems: this Worker, and any of 5xx, a logged error or a stop (not a visitor leaving)', () => {
    const body = buildQuery({ range: '24h', problems: true }, NOW);
    expect(body.timeframe).toEqual({ from: NOW - 86_400_000, to: NOW });
    expect(body.parameters.filters[0]).toMatchObject({
      key: '$metadata.service',
      value: 'myvocab',
    });
    const json = JSON.stringify(body.parameters.filters[1]);
    expect(json).toContain('"$workers.event.response.status","operation":"gte"');
    expect(json).toContain('"canceled"');
    expect(buildQuery({ range: '1h', problems: false }, NOW).parameters.filters).toHaveLength(1);
  });

  it('a cf-ray: finds its request line, then every line of that request (3 days)', async () => {
    const { calls, client } = fake([[requestEvent()], [requestEvent(), appLine]]);
    const result = await client.query({ ray: 'A66CBE7A5E9C9491-TLV' });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body.timeframe.from).toBe(NOW - 3 * 86_400_000);
    expect(calls[0]?.body.parameters.filters[1]).toEqual({
      key: '$metadata.rayId',
      operation: 'eq',
      type: 'string',
      value: RAY,
    });
    expect(JSON.stringify(calls[1]?.body.parameters.filters[1])).toContain(REQUEST_ID);
    expect(result.entries.map((e) => e.ray)).toEqual([RAY, RAY]);
    expect(result.entries[0]?.level).toBe('error');
  });

  it('an unknown cf-ray: one call, nothing found', async () => {
    const { calls, client } = fake([[]]);
    expect((await client.query({ ray: RAY })).entries).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('asks the account endpoint with the token; newest first; says when there were more', async () => {
    const many = Array.from({ length: LOG_LIMIT + 1 }, (_, i) =>
      requestEvent({ timestamp: NOW - i * 1000 }),
    );
    const { calls, client } = fake([[...many].reverse()]);
    const result = await client.query({ range: '3d', problems: true });
    expect(calls[0]?.url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct/workers/observability/telemetry/query',
    );
    expect(calls[0]?.auth).toBe('Bearer tok');
    expect(result.entries).toHaveLength(LOG_LIMIT);
    expect(result.entries[0]?.at).toBe(NOW);
    expect(result.truncated).toBe(true);
  });

  it('a refused request throws without the token or account', async () => {
    const { client } = fake([], 403);
    await expect(client.query({ range: '24h', problems: true })).rejects.toThrow('logs: HTTP 403');
  });

  it('not configured: says so and asks nothing', async () => {
    const service = new LogsService(null);
    expect(await service.report({ range: '24h', problems: true })).toEqual({
      configured: false,
      entries: [],
      truncated: false,
    });
  });
});

describe('GET /api/admin/logs', () => {
  it('validates the choices and answers "not configured" without the token', async () => {
    const { cookie } = await signIn('admin');
    const res = await authed(cookie, '/admin/logs?range=3d&problems=false');
    expect(res.status).toBe(200);
    expect(adminLogsSchema.parse(await res.json())).toEqual({
      configured: false,
      entries: [],
      truncated: false,
    });
    expect((await authed(cookie, '/admin/logs?range=7d')).status).toBe(400);
    expect((await authed(cookie, '/admin/logs?ray=not-a-ray')).status).toBe(400);
    expect((await authed(cookie, '/admin/logs?ray=8f3a1b2c4d5e6f70-TLV')).status).toBe(200);
  });
});
