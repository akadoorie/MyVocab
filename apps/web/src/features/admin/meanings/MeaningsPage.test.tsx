import type { MeaningList, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../../test/render';
import { group, id, MC, T1 } from '../../../test/resolve-group';
import { AdminApp } from '../AdminApp';

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };
const language = (code: string, name: string, dir: string, sortOrder: number) => ({
  code,
  name,
  nativeName: name,
  nameHe: name,
  dir,
  script: code === 'he' ? 'Hebr' : 'Latn',
  isActive: true,
  labels: EMPTY_CARD_LABELS,
  sortOrder,
});
const term = (termId: string, lang: string, text: string) => ({
  termId,
  lang,
  text,
  isCard: true,
  awaitingApproval: false,
});
// Synthetic content only: two meanings that may be one, and one without warnings.
const [P, Q, R] = [id(21), id(22), id(23)];
const pairMark = { key: `similar:${P}:${Q}`, reviewed: false };
const LIST: MeaningList = {
  meanings: [
    {
      meaningId: P,
      updatedAt: 1_765_000_000_000,
      startTermId: id(1),
      terms: [term(id(1), 'en', 'sample-a'), term(id(3), 'he', 'מילה-א')],
      glosses: { he: 'בד על שולחן' },
      warnings: [{ kind: 'similar', other: Q, lang: 'he', words: ['שולחן'], ...pairMark }],
    },
    {
      meaningId: Q,
      updatedAt: 1_765_000_000_000,
      startTermId: id(1),
      terms: [term(id(2), 'en', 'sample-b'), term(id(4), 'he', 'מילה-ב')],
      glosses: { he: 'כיסוי לשולחן', en: 'A long synthetic gloss' },
      warnings: [
        { kind: 'similar', other: P, lang: 'he', words: ['שולחן'], ...pairMark },
        { kind: 'crowded', lang: 'en', count: 3, key: `crowded:${Q}:en`, reviewed: false },
      ],
    },
    {
      meaningId: R,
      updatedAt: 1_765_000_000_000,
      startTermId: id(5),
      terms: [term(id(5), 'en', 'sample-c'), term(id(6), 'he', 'מילה-ג')],
      glosses: {},
      warnings: [],
    },
  ],
  total: 3,
  withWarnings: 2,
  nextCursor: null,
};

function open() {
  const urls: string[] = [];
  const marks: string[] = [];
  mockFetch(
    {
      'GET /api/admin/languages': () =>
        Response.json({
          languages: [language('en', 'English', 'ltr', 0), language('he', 'Hebrew', 'rtl', 1)],
          directions: directionsOf(['en', 'he']),
        }),
      'GET /api/admin/topics/names': () => Response.json({ topics: [] }),
      'GET /api/admin/meanings': (_init, url) => {
        urls.push(url);
        return Response.json(LIST);
      },
      [`GET /api/admin/meanings/around/${T1}`]: () => Response.json(group()),
      [`PUT /api/admin/meanings/reviews/${encodeURIComponent(pairMark.key)}`]: (_init, url) => {
        marks.push(`PUT ${decodeURIComponent(url.split('/reviews/')[1]!)}`);
        return Response.json({ ok: true });
      },
      [`DELETE /api/admin/meanings/reviews/${encodeURIComponent(pairMark.key)}`]: (_init, url) => {
        marks.push(`DELETE ${decodeURIComponent(url.split('/reviews/')[1]!)}`);
        return Response.json({ ok: true });
      },
    },
    ADMIN,
  );
  const { router } = renderRoutes(
    [{ path: '/admin/*', element: <AdminApp /> }],
    ['/admin/meanings'],
  );
  return { urls, router, marks };
}

const rows = () => screen.getAllByTestId('meaning-row');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Meanings list (D-289)', () => {
  it('a table of every meaning: its whole id, terms, glosses, and warnings on the warned rows', async () => {
    open();
    expect(await screen.findByTestId('meanings-count')).toHaveTextContent(
      '3 meanings · 2 with warnings',
    );
    const table = screen.getByRole('table', { name: 'Meanings' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Meaning (ID)', 'Terms', 'Glosses', 'Warnings']);
    const [p, q, r] = rows();
    expect(p).toHaveTextContent(P);
    // On a phone only its first part (the whole in the tooltip); ⧉ copies all of it.
    const short = p!.querySelector('[data-id-short]')!;
    expect(short).toHaveTextContent(new RegExp(`^${P.split('-')[0]}-…$`));
    expect(short).toHaveAttribute('title', P);
    expect(short).toHaveClass('md:hidden');
    expect(p!.querySelector('[data-id-full]')).toHaveClass('max-md:hidden');
    expect(within(p!).getByRole('button', { name: `Copy id ${P}` })).toBeInTheDocument();
    expect(p).toHaveAttribute('data-warned', 'true');
    expect(r).not.toHaveAttribute('data-warned');
    expect(p).toHaveTextContent(/May be the same meaning as \(Hebrew glosses share “.שולחן.”\):/);
    expect(q).toHaveTextContent('3 English terms: do they all mean the same?');
    expect(within(q!).getByTitle('A long synthetic gloss')).toBeInTheDocument();
    // Each row opens the Resolve page around its first term, on that meaning.
    expect(within(p!).getByRole('link', { name: /Resolve the meanings around/ })).toHaveAttribute(
      'href',
      `/admin/meanings/around/${id(1)}?meaning=${P}`,
    );
  });

  it('a meaning a warning names: its row, or the list filtered to it', async () => {
    const { urls } = open();
    await screen.findByTestId('meanings-count');
    fireEvent.click(within(rows()[0]!).getByRole('button', { name: `Go to meaning ${Q}` }));
    expect(rows()[1]).toHaveClass('outline-accent');
    // Not in the list (filtered out): the list shows it alone.
    fireEvent.change(screen.getByLabelText('Text or ID'), { target: { value: 'sample-a' } });
    await waitFor(() => expect(urls.at(-1)).toContain('q=sample-a'));
  });

  it('the filters and the sort are sent; a row opens Resolve with the meaning outlined', async () => {
    const { urls, router } = open();
    await screen.findByTestId('meanings-count');
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'he' } });
    fireEvent.click(screen.getByLabelText('Only with warnings'));
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'recent' } });
    await waitFor(() => expect(urls.at(-1)).toMatch(/lang=he&warnings=only&sort=recent$/));

    void router.navigate(`/admin/meanings/around/${T1}?meaning=${MC}`, {
      state: { back: { label: 'Meanings', path: '/admin/meanings' } },
    });
    const c = await screen.findByTestId('meaning-C');
    expect(c).toHaveClass('outline-accent');
    expect(screen.getByTestId('meaning-A')).not.toHaveClass('outline-accent');
    expect(within(c).getByRole('heading', { name: 'Meaning C' })).toBeInTheDocument();
    expect(within(c).getByText('ID')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to Meanings' })).toBeInTheDocument();
  });

  it('✓ marks a warning reviewed (Undo takes it back); "Show reviewed" asks for them too', async () => {
    const { urls, marks } = open();
    await screen.findByTestId('meanings-count');
    const [first] = within(rows()[1]!).getAllByRole('button', {
      name: 'Not a problem: mark it reviewed',
    });
    fireEvent.click(first!);
    await waitFor(() => expect(marks).toEqual([`PUT similar:${P}:${Q}`]));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(marks).toEqual([`PUT similar:${P}:${Q}`, `DELETE similar:${P}:${Q}`]),
    );

    fireEvent.click(screen.getByLabelText('Show reviewed'));
    await waitFor(() => expect(urls.at(-1)).toMatch(/reviewed=show$/));
  });
});
