import { SECRETS, type AdminSecrets, type SecretView } from '@myvocab/contracts';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { secretsSummary } from './Dashboard';
import { randomSecret, statusText } from './SecretsPage';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const NOW = Date.parse('2026-12-08T12:00:00Z');
const DAY = 86_400_000;
const inDays = (n: number) => new Date(NOW + n * DAY).toISOString().replace('.000Z', 'Z');

const view = (over: Partial<Record<string, Partial<SecretView>>> = {}): SecretView[] =>
  SECRETS.map((m) => {
    const base: SecretView =
      m.kind === 'token'
        ? {
            id: m.id,
            set: m.place === 'worker' ? true : null,
            expires: inDays(300),
            checkedAt: NOW,
            status: 'ok',
          }
        : { id: m.id, set: m.place.startsWith('worker') ? true : null, status: 'ok' };
    return { ...base, ...over[m.id] };
  });

const SECRETS_OK: AdminSecrets = {
  status: 'ok',
  secrets: view(),
  repos: { app: 'someone/app', content: 'someone/content' },
};

function render(body: AdminSecrets = SECRETS_OK, path = '/admin/secrets') {
  mockFetch({ 'GET /api/admin/secrets': () => Response.json(body) }, ADMIN);
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

// The page counts days from the clock: pin it to NOW, so the expected day counts don't depend on
// the day the tests run. Only Date is faked; the timers the queries wait with stay real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Secrets (D-223)', () => {
  it('every secret: kind, variable, name, why, how to renew, effects, status and where to renew', async () => {
    render();
    const row = await screen.findByTestId('secret-deployToken');
    const cells = within(row)
      .getAllByRole('cell')
      .map((c) => c.textContent);
    expect(cells.slice(0, 3)).toEqual(['Token', 'CLOUDFLARE_API_TOKEN', 'Deploy token']);
    expect(cells[3]).toMatch(/deploy the app after a push/);
    expect(cells[5]).toBe('None: the value stays the same.');
    expect(cells[6]).toMatch(/Pushes stop deploying/);
    // The leaked-token step links to this repository's environments on GitHub.
    expect(within(row).getByRole('link', { name: /GitHub environments/ })).toHaveAttribute(
      'href',
      'https://github.com/someone/app/settings/environments',
    );
    expect(within(row).getByRole('link', { name: /Open Cloudflare/ })).toHaveAttribute(
      'href',
      'https://dash.cloudflare.com/profile/api-tokens',
    );
    // Every secret has a row, in order; secrets that don't expire say so.
    expect(screen.getAllByTestId(/^secret-[a-zA-Z]+$/)).toHaveLength(SECRETS.length);
    const auth = screen.getByTestId('secret-authSecret');
    expect(auth).toHaveTextContent('Doesn’t expire. Renew only if it leaked.');
    expect(auth).toHaveTextContent('Everyone is signed out');
  });

  it('Generate: a new random value to copy, made in the browser', async () => {
    render();
    const row = await screen.findByTestId('secret-authSecret');
    fireEvent.click(within(row).getByRole('button', { name: 'Generate' }));
    // On its own line under the row.
    const box = screen.getByLabelText('New value (copy it now; it isn’t kept): Sign-in secret');
    expect((box as HTMLInputElement).value).toMatch(/^[0-9a-f]{64}$/);
    expect(randomSecret()).not.toBe(randomSecret());
  });

  it('the status words: days left, no end date, missing, not known yet', () => {
    const [token] = view();
    expect(statusText({ ...token!, expires: inDays(12) }, NOW)).toMatch(
      /^Expires \d\d\/\d\d\/2026 · in 12 days$/,
    );
    expect(statusText({ ...token!, expires: 'never' }, NOW)).toBe('No end date');
    expect(statusText({ ...token!, expires: 'inactive' }, NOW)).toBe('Expired or disabled');
    expect(statusText({ ...token!, id: 'deployToken', expires: null }, NOW)).toBe(
      'Shows after the next deploy',
    );
    expect(statusText({ id: 'authSecret', set: false, status: 'danger' }, NOW)).toBe('Missing');
    expect(statusText({ id: 'authSecret', set: true, status: 'ok' }, NOW)).toBe('Set');
    expect(statusText({ id: 'backupKey', set: null, status: 'ok' }, NOW)).toBe('In GitHub');
  });

  it('a token close to its end: yellow on the row, the menu dot and the Dashboard', async () => {
    const body: AdminSecrets = {
      ...SECRETS_OK,
      status: 'warn',
      secrets: view({ backupExportToken: { expires: inDays(20), status: 'warn' } }),
    };
    render(body);
    const row = await screen.findByTestId('secret-backupExportToken');
    expect(row).toHaveTextContent(/in 20 days/);
    expect(screen.getAllByRole('link', { name: 'Secrets (needs a look)' })[0]).toBeVisible();
    expect(secretsSummary(body, NOW)).toBe('Backup export token expires in 20 days');
    expect(
      secretsSummary(
        { ...body, secrets: view({ googleSecret: { set: false, status: 'danger' } }) },
        NOW,
      ),
    ).toBe('Google client secret is missing');
  });
});
