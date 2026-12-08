import type { AdminUsageDetails } from '@myvocab/contracts';
import { buildUsageReport } from '@myvocab/core';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.parse('2026-12-10T12:00:00Z');

const DETAILS: AdminUsageDetails = {
  connected: true,
  routes: [{ route: 'POST /api/practices', calls: 1_234, p50Ms: 18, p95Ms: 240 }],
  queries: [
    {
      sql: 'SELECT g.kind FROM term_gaps AS g',
      calls: 14,
      rowsRead: 38_906,
      rowsWritten: 0,
      durationMs: 55,
    },
  ],
  rowsReadTotal: 147_550,
  burst: [{ rule: 'practices', guest: 3, registered: 1, other: 0 }],
  partial: false,
};

function render(details: AdminUsageDetails = DETAILS, connected = true) {
  const ranges: string[] = [];
  mockFetch(
    {
      'GET /api/admin/usage': () =>
        Response.json({
          ...buildUsageReport({ plan: 'free', now: NOW, days: [] }),
          connected,
          updatedAt: null,
          liveError: false,
        }),
      'GET /api/admin/usage/details': (_init, url) => {
        ranges.push(new URL(url, 'http://x.invalid').search);
        return Response.json(details);
      },
      'GET /api/admin/languages': () => Response.json({ languages: [] }),
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/usage']);
  return ranges;
}

afterEach(() => vi.restoreAllMocks());

describe('Usage details (FR-A84b–c, D-218)', () => {
  it('the costliest statements with their share, the routes, and the burst limits hit', async () => {
    render();
    const queries = await screen.findByRole('table', { name: 'Costliest database statements' });
    expect(within(queries).getByText('SELECT g.kind FROM term_gaps AS g')).toBeVisible();
    expect(within(queries).getByText('38,906')).toBeVisible();
    expect(within(queries).getByText('26%')).toBeVisible();
    const routes = screen.getByRole('table', { name: 'API calls by route' });
    expect(within(routes).getByText('POST /api/practices')).toBeVisible();
    expect(within(routes).getByText('1,234')).toBeVisible();
    const burst = screen.getByRole('table', { name: 'Burst limits hit' });
    expect(within(burst).getByText('Practices')).toBeVisible();
  });

  it('today by default; the period changes the request', async () => {
    const ranges = render();
    await screen.findByRole('table', { name: 'API calls by route' });
    expect(ranges[0]).toBe('?range=today');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '7d' } });
    await vi.waitFor(() => expect(ranges.at(-1)).toBe('?range=7d'));
  });

  it('empty tables say so; a partial read is mentioned', async () => {
    render({ ...DETAILS, routes: [], burst: [], partial: true });
    expect(await screen.findByText('No calls counted yet.')).toBeVisible();
    expect(screen.getByText('None.')).toBeVisible();
    expect(screen.getByText(/couldn’t be read from Cloudflare just now/)).toBeVisible();
  });

  it('not shown when the analytics token is not set', async () => {
    render(DETAILS, false);
    await screen.findByText(/Not connected/);
    expect(screen.queryByRole('heading', { name: 'Details' })).toBeNull();
  });
});
