import type { AdminLanguage, DirectionSwitch, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { slugify } from './CatalogPages';

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };

// Synthetic topics only.
const EXISTING = {
  id: 1,
  slug: 'sample-one',
  name: 'Sample One',
  nameHe: null,
  isActive: true,
  sortOrder: 0,
  termCount: 0,
  excludesTopicId: null,
  builtin: false,
};
/** The built-in "Other": the terms with no topic (D-298). */
const OTHER = {
  ...EXISTING,
  id: 9,
  slug: 'other',
  name: 'Other',
  nameHe: 'שונות',
  termCount: 4,
  builtin: true,
};

function setup() {
  const posts: unknown[] = [];
  mockFetch(
    {
      'GET /api/admin/topics': () => Response.json({ topics: [EXISTING, OTHER] }),
      'POST /api/admin/topics': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json({ ...EXISTING, id: 2, slug: 'x', name: 'x' }, { status: 201 });
      },
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/topics']);
  return posts;
}

afterEach(() => vi.restoreAllMocks());

describe('slugify', () => {
  it('turns a name into a slug', () => {
    expect(slugify('Home & Garden')).toBe('home-garden');
    expect(slugify('  Crème Brûlée 2 ')).toBe('creme-brulee-2');
    expect(slugify('אוכל')).toBe('');
  });
});

describe('TopicsPage add form (FR-A30)', () => {
  it('fills the slug from the name and adds the topic', async () => {
    const posts = setup();
    await screen.findByText('Sample One');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Home & Garden' } });
    expect(screen.getByLabelText('Slug')).toHaveValue('home-garden');
    expect(
      screen.getByText('Used in CSV files. Lowercase letters, digits and dashes.'),
    ).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '+ Add topic' }));
    await waitFor(() =>
      expect(posts).toEqual([{ slug: 'home-garden', name: 'Home & Garden', nameHe: '' }]),
    );
  });

  it('stops following the name once the slug is edited', async () => {
    setup();
    await screen.findByText('Sample One');
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: 'garden' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Home & Garden' } });
    expect(screen.getByLabelText('Slug')).toHaveValue('garden');
  });

  it('reports a bad or used slug under the field and keeps Add disabled', async () => {
    setup();
    await screen.findByText('Sample One');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Anything' } });
    const slugInput = screen.getByLabelText('Slug');
    const add = screen.getByRole('button', { name: '+ Add topic' });

    fireEvent.change(slugInput, { target: { value: 'home garden' } });
    expect(screen.getByText(/Use lowercase English letters/)).toBeVisible();
    expect(slugInput).toHaveAttribute('aria-invalid', 'true');
    expect(add).toBeDisabled();

    fireEvent.change(slugInput, { target: { value: 'sample-one' } });
    expect(screen.getByText('Already used by “Sample One”.')).toBeVisible();
    expect(add).toBeDisabled();
  });

  it('asks for a slug when the name has no English letters', async () => {
    setup();
    await screen.findByText('Sample One');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'אוכל' } });
    expect(screen.getByLabelText('Slug')).toHaveValue('');
    expect(screen.getByText('Type a slug in English letters, e.g. food.')).toBeVisible();
    expect(screen.getByRole('button', { name: '+ Add topic' })).toBeDisabled();
  });

  it('lists the built-in "Other" last, with nothing to set (D-298)', async () => {
    setup();
    await screen.findByText('Sample One');
    const rows = within(screen.getByRole('list', { name: 'Topics' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    const other = rows[1]!;
    expect(within(other).getByText('Other')).toBeVisible();
    expect(within(other).getByText('Terms with no topic')).toBeVisible();
    expect(within(other).getByText('other · 4 terms')).toBeVisible();
    expect(within(other).queryAllByRole('button')).toEqual([]);
    expect(within(other).queryByRole('checkbox')).toBeNull();
    expect(within(other).queryByRole('combobox')).toBeNull();
    // The topic above it is last among the ones that move, and can't be paired with "Other".
    expect(within(rows[0]!).getByRole('button', { name: 'Sample One ↓' })).toBeDisabled();
    const partner = within(rows[0]!).getByRole('combobox');
    expect(within(partner).queryByRole('option', { name: 'Other' })).toBeNull();
  });
});

describe('LanguagesPage (FR-A35, D-027)', () => {
  const EMPTY_LABEL_TEXTS = Object.fromEntries(Object.keys(EMPTY_CARD_LABELS).map((k) => [k, '']));
  const LANGS: AdminLanguage[] = [
    {
      code: 'en',
      name: 'English',
      nativeName: 'English',
      nameHe: 'אנגלית',
      dir: 'ltr',
      script: 'Latn',
      isActive: true,
      labels: EMPTY_CARD_LABELS,
      sortOrder: 1,
    },
    {
      code: 'he',
      name: 'Hebrew',
      nativeName: 'עברית',
      nameHe: 'עברית',
      dir: 'rtl',
      script: 'Hebr',
      isActive: true,
      labels: EMPTY_CARD_LABELS,
      sortOrder: 2,
    },
  ];

  function setupLanguages() {
    const posts: unknown[] = [];
    const patches: { url: string; body: unknown }[] = [];
    let languages = [...LANGS];
    const off = new Set<string>();
    const switches: DirectionSwitch[] = [];
    const list = () => ({
      languages,
      directions: directionsOf(
        languages.map((l) => l.code),
        [...off],
        1234,
      ),
    });
    mockFetch(
      {
        'GET /api/admin/languages': () => Response.json(list()),
        'POST /api/admin/languages': (init) => {
          const body = JSON.parse(String(init?.body)) as Omit<
            AdminLanguage,
            'isActive' | 'sortOrder'
          >;
          posts.push(body);
          languages = [
            ...languages,
            {
              ...body,
              labels: { ...EMPTY_CARD_LABELS, ...body.labels },
              isActive: false,
              sortOrder: 3,
            },
          ];
          return Response.json(list(), { status: 201 });
        },
        'PUT /api/admin/languages/directions': (init) => {
          const body = JSON.parse(String(init?.body)) as DirectionSwitch;
          switches.push(body);
          const key = `${body.langSource}:${body.langTarget}`;
          if (key === 'en:he') {
            const message =
              'English → Hebrew is the default direction. Choose another default in Settings first.';
            return Response.json({ error: { code: 'CONFLICT', message } }, { status: 409 });
          }
          if (body.isOn) off.delete(key);
          else off.add(key);
          return Response.json(list());
        },
        'PATCH /api/admin/languages/he': (init, url) => {
          const body = JSON.parse(String(init?.body)) as Partial<AdminLanguage>;
          patches.push({ url, body });
          languages = languages.map((l) => (l.code === 'he' ? { ...l, ...body } : l));
          return Response.json(list());
        },
      },
      ADMIN,
    );
    renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/languages']);
    return { posts, patches, switches };
  }

  it('deletes an inactive language after asking; one still in use says why (D-295)', async () => {
    const inactive = (code: string, name: string, sortOrder: number): AdminLanguage => ({
      ...LANGS[0]!,
      code,
      name,
      nativeName: name,
      isActive: false,
      sortOrder,
    });
    let languages = [...LANGS, inactive('ar', 'Arabic', 3), inactive('es', 'Spanish', 4)];
    const deletes: string[] = [];
    const list = () => ({
      languages,
      directions: directionsOf(
        languages.map((l) => l.code),
        [],
        1,
      ),
    });
    const routes = Object.fromEntries(
      ['ar', 'es'].map((code) => [
        `DELETE /api/admin/languages/${code}`,
        () => {
          deletes.push(code);
          if (code === 'ar') {
            const message =
              'Arabic is still used by 1 term (Trash included). Only a language nothing uses can be deleted.';
            return Response.json({ error: { code: 'CONFLICT', message } }, { status: 409 });
          }
          languages = languages.filter((l) => l.code !== code);
          return Response.json(list());
        },
      ]),
    );
    mockFetch({ 'GET /api/admin/languages': () => Response.json(list()), ...routes }, ADMIN);
    renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], ['/admin/languages']);

    await screen.findByRole('button', { name: 'Delete Spanish' });
    // Active languages have none.
    expect(screen.queryByRole('button', { name: 'Delete English' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Hebrew' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Spanish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Spanish?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Spanish deleted')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Delete Spanish' })).toBeNull(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Arabic' }));
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Delete Arabic?' })).getByRole('button', {
        name: 'Delete',
      }),
    );
    expect(await screen.findByText(/Arabic is still used by 1 term/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Arabic' })).toBeInTheDocument();
    expect(deletes).toEqual(['es', 'ar']);
  });

  it('a preset fills the details; the new language is added inactive', async () => {
    const { posts } = setupLanguages();
    const preset = await screen.findByLabelText('Language');
    // Languages that already exist are not offered.
    const options = within(preset)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toContain('Arabic (العربية)');
    expect(options).not.toContain('Hebrew (עברית)');
    expect(options.at(-1)).toBe('Other (type the details)');

    fireEvent.change(preset, { target: { value: 'ar' } });
    expect(screen.getByLabelText('Code')).toHaveValue('ar');
    expect(screen.getByLabelText('Name (in English)')).toHaveValue('Arabic');
    expect(screen.getByLabelText('Native name')).toHaveValue('العربية');
    // Its name in the Hebrew UI comes with it (D-280).
    expect(screen.getByLabelText('Hebrew name')).toHaveValue('ערבית');
    expect(screen.getByLabelText('Script')).toHaveValue('Arab');
    expect(screen.getByRole('radio', { name: 'Right to left' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: '+ Add language' }));
    await waitFor(() =>
      expect(posts).toEqual([
        {
          code: 'ar',
          name: 'Arabic',
          nativeName: 'العربية',
          nameHe: 'ערבית',
          dir: 'rtl',
          script: 'Arab',
          // Its card labels come with the preset (D-229).
          labels: expect.objectContaining({ synonyms: 'مرادفات', noHints: 'لا يتوفر تلميح' }),
        },
      ]),
    );
    const list = screen.getByRole('list', { name: 'Languages' });
    const row = (await within(list).findByText('Arabic')).closest('li')!;
    expect(within(row).getByRole('checkbox', { name: 'Arabic active' })).not.toBeChecked();
    expect(within(row).getByText('Inactive')).toBeVisible();
    expect(await screen.findByText('Arabic added (inactive)')).toBeVisible();
  });

  it('"Other" starts empty and checks the code and script before Add', async () => {
    setupLanguages();
    fireEvent.change(await screen.findByLabelText('Language'), { target: { value: 'other' } });
    expect(screen.getByLabelText('Code')).toHaveValue('');
    const add = screen.getByRole('button', { name: '+ Add language' });
    expect(add).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'he' } });
    expect(screen.getByText('Already used by Hebrew.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'x1' } });
    expect(screen.getByText(/Use 2–3 lowercase letters/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'sw' } });
    fireEvent.change(screen.getByLabelText('Name (in English)'), { target: { value: 'Swahili' } });
    fireEvent.change(screen.getByLabelText('Native name'), { target: { value: 'Kiswahili' } });
    fireEvent.change(screen.getByLabelText('Script'), { target: { value: 'Abcd' } });
    expect(screen.getByText(/Unknown script code/)).toBeVisible();
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Script'), { target: { value: 'Latn' } });
    // Not without its Hebrew name (D-280).
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Hebrew name'), { target: { value: 'סווהילית' } });
    expect(add).toBeEnabled();
  });

  it('renames a language and saves its card labels, typed in its direction (D-229)', async () => {
    const { patches } = setupLanguages();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Hebrew' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Name (in English)' }), {
      target: { value: 'Modern Hebrew' },
    });
    const synonyms = screen.getByRole('textbox', { name: 'Synonyms' });
    // An empty label shows the English one it falls back to.
    expect(synonyms).toHaveAttribute('placeholder', 'Synonyms');
    expect(synonyms).toHaveAttribute('dir', 'rtl');
    fireEvent.change(synonyms, { target: { value: 'מילים נרדפות' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(patches.map((p) => p.body)).toEqual([
        {
          name: 'Modern Hebrew',
          nativeName: 'עברית',
          nameHe: 'עברית',
          labels: { ...EMPTY_LABEL_TEXTS, synonyms: 'מילים נרדפות' },
        },
      ]),
    );
    const list = screen.getByRole('list', { name: 'Languages' });
    expect(await within(list).findByText('Modern Hebrew')).toBeVisible();
    expect(await screen.findByText('Language saved')).toBeVisible();
  });

  it('turns one direction off and on; the default one stays, with the reason (D-259)', async () => {
    const { switches } = setupLanguages();
    const grid = await screen.findByRole('region', { name: 'Practice directions' });
    const box = (name: string) => within(grid).getByRole('checkbox', { name });
    expect(within(grid).getAllByRole('checkbox')).toHaveLength(4);
    const heEn = 'Hebrew → English, 1234 cards';
    expect(box(heEn)).toBeChecked();
    fireEvent.click(box(heEn));
    await waitFor(() => expect(box(heEn)).not.toBeChecked());
    expect(switches).toEqual([{ langSource: 'he', langTarget: 'en', isOn: false }]);
    fireEvent.click(box(heEn));
    await waitFor(() => expect(box(heEn)).toBeChecked());

    const enHe = 'English → Hebrew, 1234 cards';
    fireEvent.click(box(enHe));
    expect(await screen.findByText(/is the default direction\. Choose another/)).toBeVisible();
    expect(box(enHe)).toBeChecked();
  });
});
