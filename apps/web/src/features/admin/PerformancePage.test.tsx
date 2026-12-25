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
      sql: 'SELECT c.lang FROM term_cards AS c',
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

function render(details: AdminUsageDetails = DETAILS, path = '/admin/performance') {
  const ranges: string[] = [];
  mockFetch(
    {
      'GET /api/admin/usage': () =>
        Response.json({
          ...buildUsageReport({ plan: 'free', now: NOW, days: [] }),
          connected: details.connected,
          updatedAt: null,
          liveError: false,
        }),
      'GET /api/admin/usage/details': (_init, url) => {
        ranges.push(new URL(url, 'http://x.invalid').search);
        return Response.json(details);
      },
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
  return ranges;
}

afterEach(() => vi.restoreAllMocks());

describe('Performance (FR-A84b–c, D-218, D-220)', () => {
  it('the costliest statements with their share, the routes, and the burst limits hit', async () => {
    render();
    const queries = await screen.findByRole('table', { name: 'Costliest database statements' });
    expect(within(queries).getByText('SELECT c.lang FROM term_cards AS c')).toBeVisible();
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

  it('without the analytics token: says so, no tables', async () => {
    render({ ...DETAILS, connected: false });
    expect(await screen.findByText(/Not connected/)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('its own page under Usage: the meters stay on Usage, whose rows-read card links here', async () => {
    const ranges = render(DETAILS, '/admin/usage');
    const link = await screen.findByRole('link', { name: 'See what reads them in Performance' });
    expect(screen.queryByRole('table')).toBeNull();
    expect(ranges).toEqual([]);
    const menu = within(screen.getAllByRole('group', { name: 'System' })[0]!);
    expect(menu.getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Usage',
      'Storage',
      'Performance',
      'Backups',
      'Logs',
      'Audit log',
      'Secrets',
    ]);
    fireEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'Performance', level: 1 })).toBeVisible();
    expect(await screen.findByRole('table', { name: 'API calls by route' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Back to Usage' })).toBeVisible();
  });
});
