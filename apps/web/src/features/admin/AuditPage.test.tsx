import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { shortActor } from './AuditPage';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const TERM_ID = '0b9d5c2e-4a1f-4c3b-9e7d-2f6a8b1c3d4e';

function render() {
  const fetch = mockFetch(
    {
      'GET /api/admin/audit': () =>
        Response.json({
          entries: [
            {
              id: 2,
              createdAt: Date.UTC(2026, 11, 7, 9, 30),
              actorUserId: 'u1',
              actorEmail: 'someone@gmail.com',
              action: 'term.update',
              entityType: 'term',
              entityId: TERM_ID,
              details: { field: 'text' },
            },
            {
              id: 1,
              createdAt: Date.UTC(2026, 11, 7, 8, 0),
              actorUserId: null,
              actorEmail: null,
              action: 'limit.exceeded',
              entityType: 'usage',
              entityId: 'ip:abc',
              details: null,
            },
          ],
          nextCursor: null,
        }),
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/audit']);
  return fetch;
}

afterEach(() => vi.restoreAllMocks());

describe('Audit log (FR-A70)', () => {
  it('Refresh reads the list again and shows when it was read', async () => {
    const fetch = render();
    await screen.findByRole('table', { name: 'Audit log' });
    expect(screen.getByTestId('audit-updated')).toHaveTextContent(/^updated \d\d:\d\d:\d\d$/);
    const reads = () =>
      fetch.mock.calls.filter(([u]) => String(u).includes('/api/admin/audit')).length;
    const before = reads();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await vi.waitFor(() => expect(reads()).toBe(before + 1));
  });

  it('a table with a header row; one entry per row, each item in its own column', async () => {
    render();
    const table = await screen.findByRole('table', { name: 'Audit log' });
    const [header, first, second] = within(table).getAllByRole('row');
    expect(
      within(header!)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Time', 'Action', 'Entity', 'ID', 'Actor']);
    const cells = within(first!).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent('term.update');
    expect(cells[2]).toHaveTextContent('term');
    expect(cells[3]).toHaveTextContent(TERM_ID);
    // The address without its domain; the full one on hover.
    expect(within(cells[4]!).getByText('someone')).toHaveAttribute('title', 'someone@gmail.com');
    expect(within(second!).getAllByRole('cell')[4]).toHaveTextContent('System');
    // The action opens its details; an entry without details has a plain action.
    const action = within(first!).getByRole('button', { name: 'term.update' });
    expect(action).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(action);
    expect(action).toHaveAttribute('aria-expanded', 'true');
    expect(table).toHaveTextContent('"field": "text"');
    fireEvent.click(action);
    expect(table).not.toHaveTextContent('"field": "text"');
    expect(within(second!).queryByRole('button')).toBeNull();
  });

  it('shortActor drops the domain only when there is one', () => {
    expect(shortActor('a.b@gmail.com')).toBe('a.b');
    expect(shortActor('no-domain')).toBe('no-domain');
  });
});
