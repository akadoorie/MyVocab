import type { AdminUsage } from '@myvocab/contracts';
import { buildUsageReport, dayMinus, type UsageDay } from '@myvocab/core';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { formatBytes, formatCount, formatMs, meterSummary, USAGE_REFRESH_MS } from './UsagePage';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.parse('2026-12-10T12:00:00Z');
const TODAY = '2026-12-10';

function usage(
  days: UsageDay[],
  extra: Partial<AdminUsage> = {},
  plan: 'free' | 'paid' = 'free',
): AdminUsage {
  return {
    ...buildUsageReport({ plan, now: NOW, days }),
    connected: true,
    updatedAt: new Date(NOW).toISOString(),
    liveError: false,
    ...extra,
  };
}

const STATS = {
  terms: {
    total: 3,
    byLang: [],
    notCards: 0,
    awaitingApproval: 0,
    multipleMeanings: 0,
    sampleSet: 0,
    sampleByDirection: [],
  },
  unused: { cardsNotDealt: 0, otherNoCard: 2, unusedMeaning: 0, emptyTopics: 0 },
  users: { total: 1, admins: 1 },
  trash: 0,
  limitEvents24h: 0,
};

function render(path: string, body: AdminUsage) {
  mockFetch(
    {
      'GET /api/admin/usage': () => Response.json(body),
      'GET /api/admin/stats': () => Response.json(STATS),
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
    },
    ADMIN,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

afterEach(() => vi.restoreAllMocks());

describe('formatting', () => {
  it('counts, sizes and times read at a glance', () => {
    expect(formatCount(41_200)).toBe('41,200');
    expect(formatCount(900_000)).toBe('900,000');
    expect(formatCount(5_000_000)).toBe('5M');
    expect(formatCount(25_000_000_000)).toBe('25B');
    expect(formatBytes(1_507_328)).toBe('1.5 MB');
    expect(formatBytes(500_000_000)).toBe('500 MB');
    expect(formatBytes(10_000_000_000)).toBe('10 GB');
    expect(formatMs(0.74)).toBe('0.7 ms');
    expect(formatMs(87.2)).toBe('87 ms');
    expect(formatMs(null)).toBe('–');
  });
});

describe('Dashboard usage row (FR-A82)', () => {
  it('names the meter closest to its limit and opens the Usage page with a way back', async () => {
    const body = usage([{ day: TODAY, requests: 41_200, dbSizeBytes: 38_000_000 }]);
    render('/admin', body);
    const row = await screen.findByTestId('usage-row');
    // 41% now, but ~82% by midnight at today's pace: amber.
    expect(row).toHaveTextContent('Usage: Watch · API requests 41% today');
    fireEvent.click(row);
    expect(await screen.findByRole('heading', { name: 'Usage', level: 1 })).toBeVisible();
    expect(screen.getByRole('button', { name: /Back to Dashboard/ })).toBeVisible();
  });

  it('when all is well it says which meter is highest', () => {
    const body = usage([{ day: TODAY, requests: 2_000 }]);
    const head = body.meters.find((m) => m.id === body.headline)!;
    expect(body.status).toBe('ok');
    expect(meterSummary(head)).toBe('API requests 2% today');
  });

  it('a stopped request is urgent', async () => {
    render('/admin', usage([{ day: dayMinus(TODAY, 2), cpuStopped: 1 }]));
    expect(await screen.findByTestId('usage-row')).toHaveTextContent(
      'Usage: Urgent · Requests stopped for CPU: 1',
    );
  });
});

describe('Usage page (FR-A80)', () => {
  it("says where the limits come from and when they were checked (Cloudflare's pages)", async () => {
    render('/admin/usage', usage([]));
    expect(
      await screen.findByText(/Limits as published by Cloudflare, checked 06\/12\/2026/),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Workers' })).toHaveAttribute(
      'href',
      'https://developers.cloudflare.com/workers/platform/pricing/',
    );
    expect(screen.getByRole('link', { name: 'D1' })).toHaveAttribute(
      'href',
      'https://developers.cloudflare.com/d1/platform/pricing/',
    );
  });

  it('shows each meter with its limit, forecasts and the last 30 days', async () => {
    const days: UsageDay[] = [
      ...Array.from({ length: 10 }, (_, i) => ({
        day: dayMinus(TODAY, 10 - i),
        requests: 1_000 * (i + 1),
        dbTimeP95Ms: 0.8,
      })),
      {
        day: TODAY,
        requests: 41_200,
        rowsRead: 900_000,
        rowsWritten: 6_100,
        dbSizeBytes: 38_000_000,
        cpuP50Ms: 10.4,
        cpuP99Ms: 78,
        cpuStopped: 0,
        dbTimeP95Ms: 0.7,
      },
    ];
    render('/admin/usage', usage(days));
    const requests = await screen.findByTestId('meter-requests');
    expect(requests).toHaveTextContent('41,200/ 100,000 per day· 41%');
    expect(requests).toHaveTextContent('on pace for 82% today');
    expect(requests).toHaveTextContent('busiest day: 41% (10/12)');
    expect(within(requests).getByText('Watch')).toBeVisible();
    expect(screen.getByTestId('meter-dbSize')).toHaveTextContent('38 MB/ 500 MB· 7.6%');
    // What takes the space, by type (D-294).
    expect(
      within(screen.getByTestId('meter-dbSize')).getByRole('link', {
        name: 'See what takes the space in Storage',
      }),
    ).toHaveAttribute('href', '/admin/storage');
    expect(screen.getByTestId('meter-cpu')).toHaveTextContent(
      'typical 10 ms · slowest 1% 78 ms · limit 10 ms per request',
    );
    expect(screen.getByTestId('meter-dbTime')).toHaveTextContent('typical 0.8 ms');
    expect(screen.getByRole('img', { name: 'API requests, last 30 days' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Plan: Free' })).toHaveAttribute(
      'href',
      '/admin/settings',
    );
    expect(screen.queryByText(/Not connected/)).toBeNull();
  });

  it('says when it isn’t connected or Cloudflare couldn’t be read', async () => {
    render(
      '/admin/usage',
      usage([{ day: TODAY, dbSizeBytes: 1_500_000 }], {
        connected: false,
        updatedAt: null,
      }),
    );
    expect(await screen.findByText(/Not connected: only the database size/)).toBeVisible();
    vi.restoreAllMocks();
  });

  it('refreshes itself every 5 minutes while open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let calls = 0;
      const body = usage([{ day: TODAY, requests: 100 }]);
      mockFetch(
        {
          'GET /api/admin/usage': () => {
            calls += 1;
            return Response.json(body);
          },
          'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
        },
        ADMIN,
      );
      renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/usage']);
      await screen.findByTestId('meter-requests');
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(USAGE_REFRESH_MS - 1_000);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      await vi.waitFor(() => expect(calls).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it('Paid plan: month to date and the estimated extra cost', async () => {
    const days = Array.from({ length: 10 }, (_, i) => ({
      day: dayMinus(TODAY, 9 - i),
      requests: i === 9 ? 500_000 : 1_000_000,
    }));
    render('/admin/usage', usage(days, {}, 'paid'));
    const requests = await screen.findByTestId('meter-requests');
    expect(requests).toHaveTextContent('API requests · this month');
    expect(requests).toHaveTextContent('9.5M/ 10M per month');
    expect(requests).toHaveTextContent('about $6.30 extra');
    expect(screen.getByText('Estimated extra cost this month: $6.30')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Plan: Workers Paid' })).toBeVisible();
  });
});
