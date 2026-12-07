import type { AdminBackups } from '@myvocab/contracts';
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.UTC(2026, 11, 7, 3, 17);

function backups(extra: Partial<AdminBackups> = {}): AdminBackups {
  const run = {
    status: 'ok' as const,
    at: NOW,
    repo: 'someone/content-repo',
    runId: '42',
    commit: 'abc1234def',
    tables: { terms: 1240, meanings: 1610, topics: 18, languages: 3 },
    changes: { added: 4, edited: 11, deleted: 1 },
  };
  const fresh = { lastSuccess: NOW, last: run, stale: false };
  return {
    configured: true,
    status: 'ok',
    content: { ...fresh, history: [run] },
    full: { lastSuccess: NOW, last: { status: 'ok', at: NOW, sizeBytes: 1_800_000 }, stale: false },
    restoreTest: { lastSuccess: NOW, last: { status: 'ok', at: NOW }, stale: false },
    timeTravel: { retentionDays: 7, oldest: NOW - 7 * 86_400_000, status: 'ok' },
    live: { terms: 1244, meanings: 1610, topics: 18, languages: 3 },
    ...extra,
  };
}

const STATS = {
  terms: {
    total: 3,
    byLang: [],
    notCards: 0,
    awaitingApproval: 0,
    missingTranslation: {},
    noGloss: 0,
    noHints: 0,
    multipleMeanings: 0,
    sampleSet: 0,
    sampleByDirection: [],
  },
  users: { total: 1, admins: 1 },
  trash: 0,
  limitEvents24h: 0,
  deployedAt: null,
  version: null,
};

function render(body: AdminBackups, path = '/admin/backups') {
  mockFetch(
    {
      'GET /api/admin/backups': () => Response.json(body),
      'GET /api/admin/stats': () => Response.json(STATS),
      'GET /api/admin/languages': () => Response.json({ languages: [] }),
    },
    ADMIN,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

afterEach(() => vi.restoreAllMocks());

describe('Backups page (PRD §7.12)', () => {
  it('shows each backup, its counts, what changed and links to the commit and run', async () => {
    render(backups());
    expect(await screen.findByRole('heading', { name: 'Backups', level: 1 })).toBeVisible();
    const tables = screen.getByTestId('content-tables');
    // The live count differs from the snapshot: edits since.
    expect(tables).toHaveTextContent('Terms 1,240 (now 1,244)');
    expect(tables).toHaveTextContent('Meanings 1,610');
    expect(tables).not.toHaveTextContent('now 1,610');
    expect(screen.getAllByText('+4 · 11 edited · 1 deleted')[0]).toBeVisible();
    expect(screen.getAllByRole('link', { name: /commit abc1234/ })[0]).toHaveAttribute(
      'href',
      'https://github.com/someone/content-repo/commit/abc1234def',
    );
    expect(screen.getByText(/1\.8 MB/)).toBeVisible();
    expect(screen.getByText(/any minute in the last 7 days/)).toBeVisible();
  });

  it('a backup never made or overdue is red, and the page says so', async () => {
    render(
      backups({
        status: 'danger',
        full: { lastSuccess: null, last: null, stale: true },
      }),
    );
    const card = (await screen.findByRole('heading', { name: 'Learner data' })).closest('section')!;
    expect(within(card).getByText('Urgent')).toBeVisible();
    expect(within(card).getByText('Never')).toBeVisible();
  });

  it('says when the report secret is not set', async () => {
    render(backups({ configured: false }));
    expect(await screen.findByText(/BACKUP_REPORT_SECRET/)).toBeVisible();
  });

  it('is in the admin menu, after Usage', async () => {
    render(backups());
    await screen.findByRole('heading', { name: 'Backups', level: 1 });
    const links = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
      .filter((h) => h === '/admin/usage' || h === '/admin/backups' || h === '/admin/audit');
    expect(links.slice(0, 3)).toEqual(['/admin/usage', '/admin/backups', '/admin/audit']);
  });

  it('the Dashboard row says the status and when the content was last backed up', async () => {
    render(backups({ status: 'danger' }), '/admin');
    const row = await screen.findByTestId('backups-row');
    expect(row).toHaveTextContent(/^Backups: Urgent · content \d\d\/12\/2026 \d\d:\d\d/);
    expect(row).toHaveAttribute('href', '/admin/backups');
  });

  it('the menu is in sections, with a dot on Backups when it needs attention (D-194)', async () => {
    render(backups({ status: 'danger' }), '/admin/backups');
    await screen.findByRole('heading', { name: 'Backups', level: 1 });
    const nav = screen.getAllByRole('navigation', { name: 'Admin' })[0]!;
    for (const name of ['Content', 'People', 'System'])
      expect(within(nav).getByRole('group', { name })).toBeVisible();
    const system = within(nav).getByRole('group', { name: 'System' });
    const link = within(system).getByRole('link', { name: 'Backups (urgent)' });
    expect(link).toHaveAttribute('href', '/admin/backups');
    expect(within(link).getByTestId('nav-dot')).toBeVisible();
    // Trash is with the content; nothing is shown on Usage while it is all right or unknown.
    const content = within(nav).getByRole('group', { name: 'Content' });
    expect(within(content).getByRole('link', { name: 'Trash' })).toBeVisible();
    expect(within(system).getByRole('link', { name: 'Usage' })).toBeVisible();
  });
});

