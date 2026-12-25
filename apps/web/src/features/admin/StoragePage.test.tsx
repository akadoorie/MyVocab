import type { AdminStorage, StorageGaugeView } from '@myvocab/contracts';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { formatSize, storageHeadline } from './StoragePage';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.UTC(2026, 11, 18, 3, 17);

function gauge(value: number, limit: number | null): StorageGaugeView {
  const percent = limit ? (value / limit) * 100 : null;
  const status = percent === null || percent < 70 ? 'ok' : percent < 90 ? 'warn' : 'danger';
  return { value, limit, percent, status };
}

function storage(extra: Partial<AdminStorage> = {}): AdminStorage {
  return {
    plan: 'free',
    status: 'ok',
    database: {
      size: gauge(1_840_000, 500e6),
      change: { bytes: 120_000, since: '2026-11-18' },
      measuredAt: NOW,
      measureAgainAt: null,
      groups: [
        {
          id: 'vocabulary',
          bytes: 294_000,
          rows: 1_580,
          change: { bytes: 12_000, since: '2026-11-18' },
          tables: [
            { name: 'terms', rows: 367, bytes: 140_000 },
            { name: 'meanings', rows: 170, bytes: 18_700 },
          ],
        },
        {
          id: 'derived',
          bytes: 802_000,
          rows: 5_399,
          change: null,
          tables: [{ name: 'term_cards', rows: 628, bytes: 293_000 }],
        },
        { id: 'overhead', bytes: 520_000, rows: null, change: null, tables: [] },
      ],
    },
    github: {
      measuredAt: NOW,
      stale: false,
      repos: [
        {
          repo: 'someone/content-repo',
          visibility: 'private',
          size: gauge(5_400_000, 1e9),
          change: null,
          files: [
            { name: 'docs', bytes: 524_000 },
            { name: '.', bytes: 20_000 },
          ],
          history: 4_400_000,
          largestFile: gauge(300_000, 100e6),
          artifacts: {
            total: gauge(11_600_000, 500e6),
            kinds: [
              { name: 'full-backup', count: 12, bytes: 9_300_000 },
              { name: 'content-backup', count: 5, bytes: 2_300_000 },
            ],
          },
          cache: gauge(324e6, 10e9),
        },
        {
          repo: 'someone/code-repo',
          visibility: 'public',
          size: gauge(4_000_000, 1e9),
          change: null,
          files: [],
          history: null,
          largestFile: null,
          artifacts: {
            total: gauge(32e6, null),
            kinds: [{ name: 'playwright-report', count: 2, bytes: 23e6 }],
          },
          cache: null,
        },
      ],
    },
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

function render(body: AdminStorage, path = '/admin/storage', onMeasure?: () => AdminStorage) {
  mockFetch(
    {
      'GET /api/admin/storage': () => Response.json(body),
      'POST /api/admin/storage/measure': () => Response.json(onMeasure ? onMeasure() : body),
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
      'GET /api/admin/stats': () => Response.json(STATS),
    },
    ADMIN,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

afterEach(() => vi.restoreAllMocks());

describe('formatSize', () => {
  it('reads bytes in decimal units, as the limits are published', () => {
    expect(formatSize(850)).toBe('850 B');
    expect(formatSize(12_340)).toBe('12.3 KB');
    expect(formatSize(1_840_000)).toBe('1.8 MB');
    expect(formatSize(500e6)).toBe('500 MB');
    expect(formatSize(10e9)).toBe('10 GB');
    expect(formatSize(-3_000)).toBe('-3 KB');
  });
});

describe('Storage page (D-294)', () => {
  it('shows the database against its limit and by type, each type opening to its tables', async () => {
    render(storage());
    expect(await screen.findByRole('heading', { name: 'Storage', level: 1 })).toBeVisible();
    const db = screen.getByTestId('storage-database');
    expect(db).toHaveTextContent('1.8 MB/ 500 MB· 0.4%');
    expect(db).toHaveTextContent('+120 KB since 18/11');
    expect(screen.getByTestId('storage-composition')).toHaveAccessibleName(
      'The database by type: Vocabulary 18%, Cards and search 50%, Free space and overhead 32%',
    );
    const groups = within(screen.getByTestId('storage-groups'));
    expect(groups.getByRole('rowheader', { name: /Free space and overhead/ })).toBeVisible();
    expect(groups.queryByText('terms')).toBeNull();
    const open = groups.getByRole('button', { name: 'Vocabulary: show its tables' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(groups.getByRole('rowheader', { name: 'terms' })).toBeVisible();
    expect(groups.getByText('+12 KB since 18/11')).toBeVisible();
  });

  it('shows each repository: files, older versions, artifacts by kind, caches', async () => {
    render(storage());
    const content = await screen.findByTestId('storage-repo-content-repo');
    expect(content).toHaveTextContent('GitHub · private');
    expect(content).toHaveTextContent('5.4 MB/ 1 GB recommended');
    expect(content).toHaveTextContent('top-level files');
    expect(content).toHaveTextContent('Older versions4.4 MB');
    const artifacts = screen.getByTestId('storage-artifacts-content-repo');
    expect(artifacts).toHaveTextContent('11.6 MB/ 500 MB');
    expect(artifacts).toHaveTextContent('Learner data backups ×: 12');
    const code = screen.getByTestId('storage-artifacts-code-repo');
    expect(code).toHaveTextContent('no limit for a public repository');
    expect(code).toHaveTextContent('Test reports');
    expect(screen.getByTestId('storage-unmeasured')).toHaveTextContent('Worker logs · kept 3 days');
  });

  it('turns a figure near its limit amber or red, with the word beside it', async () => {
    const body = storage({ status: 'danger' });
    body.github.repos[0]!.artifacts!.total = gauge(460e6, 500e6);
    body.github.repos[0]!.size = gauge(750e6, 1e9);
    render(body);
    const artifacts = await screen.findByTestId('storage-artifacts-content-repo');
    expect(within(artifacts).getByText('Urgent')).toHaveClass('text-dontknow');
    const content = screen.getByTestId('storage-repo-content-repo');
    // The card shows its worst figure.
    expect(within(content).getAllByText('Urgent')[0]).toBeVisible();
    // The menu's dot says it too.
    expect(await screen.findByRole('link', { name: 'Storage (urgent)' })).toBeVisible();
  });

  it('"Measure now" measures, then waits 10 minutes', async () => {
    const after = storage();
    after.database.measureAgainAt = NOW + 600_000;
    render(storage(), '/admin/storage', () => after);
    const button = await screen.findByRole('button', { name: 'Measure now' });
    fireEvent.click(button);
    expect(await screen.findByText(/^again from /)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Measure now' })).toBeDisabled();
  });

  it('says when GitHub hasn’t reported yet or is late', async () => {
    render(storage({ github: { measuredAt: null, stale: true, repos: [] } }));
    expect(await screen.findByText(/GitHub not reported yet/)).toBeVisible();
  });

  it('warns when GitHub hasn’t reported for over 36 hours', async () => {
    render(storage({ github: { ...storage().github, stale: true } }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      /GitHub last reported .* may have stopped/,
    );
  });

  it('is in the admin menu, between Usage and Performance', async () => {
    render(storage());
    await screen.findByRole('heading', { name: 'Storage', level: 1 });
    const nav = screen.getAllByRole('navigation', { name: 'Admin' })[0]!;
    const system = within(nav).getByRole('group', { name: 'System' });
    const names = within(system)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(names.slice(0, 3)).toEqual(['Usage', 'Storage', 'Performance']);
  });

  it('the Dashboard row says the status and the figure nearest its limit', async () => {
    render(storage(), '/admin');
    const row = await screen.findByTestId('storage-row');
    expect(row).toHaveTextContent('Storage: OK · highest: content-repo caches 3.2%');
    expect(row).toHaveAttribute('href', '/admin/storage');
  });

  it('names the figure nearest its limit for the Dashboard', () => {
    const head = storageHeadline(storage());
    expect(head?.name).toBe('content-repo caches');
    expect(head?.percent).toBeCloseTo(3.24);
    const none = storage({ github: { measuredAt: null, stale: true, repos: [] } });
    none.database.size = null;
    expect(storageHeadline(none)).toBeNull();
  });
});
