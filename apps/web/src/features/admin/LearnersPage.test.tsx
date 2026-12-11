import { LEARNER_METRICS, type AdminLearners } from '@myvocab/contracts';
import { dayMinus } from '@myvocab/core';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';

const ADMIN = { ...TEST_USER, role: 'admin' as const };
const TODAY = '2026-12-10';

function learners(extra: Partial<AdminLearners> = {}): AdminLearners {
  const history = Array.from({ length: 30 }, (_, i) => ({
    day: dayMinus(TODAY, 29 - i),
    value: i < 20 ? null : i,
  }));
  return {
    registered: 120,
    stats: LEARNER_METRICS.map((id, n) => ({
      id,
      today: 10 + n,
      week: 40 + n,
      month: 1_200 + n,
      history,
    })),
    mostKnown: [{ termId: 't1', text: 'abundant', lang: 'en', known: 41 }],
    fewestKnown: [],
    rankedOn: TODAY,
    ...extra,
  };
}

function render(body: AdminLearners) {
  mockFetch(
    {
      'GET /api/admin/learners': () => Response.json(body),
      'GET /api/admin/languages': () => Response.json({ languages: [], directions: [] }),
    },
    ADMIN,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/learners']);
}

afterEach(() => vi.restoreAllMocks());

describe('Learners page (FR-A85–A88)', () => {
  it('one card per statistic: today, the last 7 and 30 days, and the registered total on sign-ups', async () => {
    render(learners());
    expect(await screen.findByRole('heading', { name: 'Learners', level: 1 })).toBeVisible();
    const active = screen.getByTestId('stat-active');
    expect(active).toHaveTextContent('Active learners');
    expect(active).toHaveTextContent('10today');
    expect(active).toHaveTextContent('40 last 7 days · 1,200 last 30 days');
    expect(screen.getByTestId('stat-signups')).toHaveTextContent('· 120 registered');
    expect(screen.getByTestId('stat-guestPractices')).toHaveTextContent('Practices · guests');
    expect(
      within(active).getByRole('img', { name: 'Active learners, last 30 days' }),
    ).toBeVisible();
  });

  it('the most known terms link to the term, and an empty list says so', async () => {
    render(learners());
    const link = await screen.findByRole('link', { name: 'abundant' });
    expect(link).toHaveAttribute('href', '/admin/terms/t1');
    expect(link.closest('li')).toHaveTextContent('41 learners');
    expect(screen.getByText('Nothing yet')).toBeVisible();
    expect(screen.getAllByText('counted 10/12')).toHaveLength(2);
  });

  it('hovering a bar shows its day and value; a day with nothing stored says so', async () => {
    render(learners());
    const card = await screen.findByTestId('stat-known');
    const bars = within(card).getByRole('img').querySelectorAll('rect[fill="transparent"]');
    fireEvent.mouseEnter(bars[29]!);
    expect(card).toHaveTextContent('10/12: 29');
    fireEvent.mouseEnter(bars[0]!);
    expect(card).toHaveTextContent('11/11: no data');
  });

  it('is in the admin menu', async () => {
    render(learners());
    await screen.findByRole('heading', { name: 'Learners', level: 1 });
    expect(screen.getAllByRole('link', { name: 'Learners' })[0]).toHaveAttribute(
      'href',
      '/admin/learners',
    );
  });
});
