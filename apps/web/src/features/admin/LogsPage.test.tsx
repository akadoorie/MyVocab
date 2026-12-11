import type { AdminLogs, LogEntry } from '@myvocab/contracts';
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.UTC(2026, 11, 8, 12, 0, 7);

const line = (extra: Partial<LogEntry> = {}): LogEntry => ({
  at: NOW,
  trigger: 'fetch',
  method: 'POST',
  path: '/api/me/known',
  status: 500,
  outcome: 'ok',
  level: null,
  message: null,
  durationMs: 40,
  ray: '8f3a1b2c4d5e6f70-TLV',
  ...extra,
});

function render(body: AdminLogs, path = '/admin/logs') {
  const urls: string[] = [];
  mockFetch(
    {
      'GET /api/admin/logs': (_init, url) => {
        urls.push(new URL(url, 'http://x.invalid').search);
        return Response.json(body);
      },
      'GET /api/admin/stats': () => Response.json({}),
      'GET /api/admin/usage': () => Response.json({}),
      'GET /api/admin/backups': () => Response.json({}),
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
  return urls;
}

afterEach(() => vi.restoreAllMocks());

describe('Logs page (PRD §7.13, D-216)', () => {
  it('lists the lines: request, status in red for a problem, the message and the cf-ray', async () => {
    render({
      configured: true,
      truncated: false,
      entries: [
        line(),
        line({
          method: null,
          path: null,
          status: null,
          level: 'error',
          message: '{"level":"error","name":"TypeError"}',
        }),
        line({ trigger: 'cron', method: null, path: null, status: null, ray: null }),
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Logs', level: 1 })).toBeVisible();
    expect(await screen.findByText('POST /api/me/known')).toBeVisible();
    expect(screen.getByText('500')).toHaveClass('text-dontknow');
    expect(screen.getByText('name: TypeError')).toBeVisible();
    expect(screen.getByText('hourly job')).toBeVisible();
    expect(screen.getAllByRole('button', { name: '8f3a1b2c4d5e6f70-TLV' })).toHaveLength(2);
  });

  it('asks for problems in the last 24 hours by default; the choices change the request', async () => {
    const urls = render({ configured: true, truncated: false, entries: [] });
    expect(await screen.findByText('Nothing in this period.')).toBeVisible();
    expect(urls[0]).toBe('?range=24h');
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'all' } });
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '3d' } });
    await vi.waitFor(() => expect(urls.at(-1)).toBe('?range=3d&problems=false'));
  });

  it('a cf-ray shows only that request; a bad one is explained, not sent', async () => {
    const urls = render({ configured: true, truncated: false, entries: [line()] });
    const button = await screen.findByRole('button', { name: '8f3a1b2c4d5e6f70-TLV' });
    fireEvent.click(button);
    await vi.waitFor(() => expect(urls.at(-1)).toBe('?ray=8f3a1b2c4d5e6f70-TLV'));
    expect(screen.getByLabelText('Period')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('cf-ray'), { target: { value: 'nope' } });
    fireEvent.submit(screen.getByLabelText('cf-ray').closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(/16 letters and digits/);
    expect(urls.at(-1)).toBe('?ray=8f3a1b2c4d5e6f70-TLV');
  });

  it('says when it is not set up', async () => {
    render({ configured: false, truncated: false, entries: [] });
    expect(await screen.findByText(/Workers Observability: Read/)).toBeVisible();
  });

  it('the app JSON reads as "msg · name: value"', async () => {
    render({
      configured: true,
      truncated: false,
      entries: [line({ message: '{"level":"error","msg":"cron failed","name":"TimeoutError"}' })],
    });
    expect(await screen.findByText('cron failed · name: TimeoutError')).toBeVisible();
  });

  it('no Detail column when no line has one', async () => {
    render({ configured: true, truncated: false, entries: [line()] });
    await screen.findByText('POST /api/me/known');
    expect(screen.queryByRole('columnheader', { name: 'Detail' })).toBeNull();
  });

  it('Refresh reads the list again and shows when it was read', async () => {
    const urls = render({ configured: true, truncated: false, entries: [line()] });
    await screen.findByText('POST /api/me/known');
    expect(screen.getByTestId('logs-updated')).toHaveTextContent(/^updated \d\d:\d\d:\d\d$/);
    const before = urls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await vi.waitFor(() => expect(urls.length).toBe(before + 1));
    expect(urls.at(-1)).toBe('?range=24h');
  });

  it('says when the list was cut', async () => {
    render({ configured: true, truncated: true, entries: [line()] });
    expect(await screen.findByText(/Showing the newest 1/)).toBeVisible();
  });

  it('is in the admin menu between Backups and Audit log', async () => {
    render({ configured: true, truncated: false, entries: [] });
    await screen.findByRole('heading', { name: 'Logs', level: 1 });
    const links = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h === '/admin/backups' || h === '/admin/logs' || h === '/admin/audit');
    expect(links.slice(0, 3)).toEqual(['/admin/backups', '/admin/logs', '/admin/audit']);
  });
});
