import type { AdminTerm, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../test/render';
import { AdminApp } from './AdminApp';
import { deployedText } from './Dashboard';

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };

// Synthetic content only.
const TERM_ID = '11111111-1111-4111-8111-111111111111';
const MEANING_ID = '22222222-2222-4222-8222-222222222222';
const HE_ID = '33333333-3333-4333-8333-333333333333';
const TERM: AdminTerm = {
  termId: TERM_ID,
  text: 'sample-term',
  lang: 'en',
  isCard: true,
  awaitingApproval: false,
  inSampleSet: true,
  topicIds: [],
  topics: [],
  literal: {},
  literalSameAsTranslation: [],
  meanings: [
    {
      meaningId: MEANING_ID,
      version: 1,
      glosses: { en: 'A synthetic gloss' },
      terms: [
        {
          termId: HE_ID,
          lang: 'he',
          text: 'מילה',
          isCard: false,
          awaitingApproval: false,
          hints: [],
          otherSynonyms: [],
        },
      ],
      hints: ['First hint.'],
      otherSynonyms: [],
    },
  ],
  version: 1,
  createdAt: 1,
  updatedAt: 1,
  savedCount: 2,
  warnings: [{ path: 'meanings[0]', code: 'EMPTY_MEANING', message: 'A synthetic warning' }],
  playableTargets: ['he', 'en'],
};

const LANGUAGES = {
  languages: [
    {
      code: 'en',
      name: 'English',
      nativeName: 'English',
      nameHe: 'אנגלית',
      dir: 'ltr',
      script: 'Latn',
      isActive: true,
      labels: EMPTY_CARD_LABELS,
      sortOrder: 0,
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
      sortOrder: 1,
    },
  ],
  directions: directionsOf(['en', 'he']),
};

const emptyList = () => Response.json({ terms: [], nextCursor: null, total: 0, pageSize: 50 });

function render(path: string, routes: Parameters<typeof mockFetch>[0], user: SessionUser = ADMIN) {
  mockFetch(
    {
      'GET /api/admin/languages': () => Response.json(LANGUAGES),
      'GET /api/admin/topics': () => Response.json({ topics: [] }),
      'GET /api/admin/topics/names': () => Response.json({ topics: [] }),
      'GET /api/admin/terms': emptyList,
      ...routes,
    },
    user,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('AdminApp', () => {
  it('shows "Admins only" to non-admins', async () => {
    render('/admin', {}, TEST_USER);
    expect(await screen.findByRole('heading', { name: 'Admins only' })).toBeVisible();
  });

  it('every page: the live version and when it was deployed, under the logo in the top bar (D-221, D-286)', async () => {
    let reads = 0;
    const version = (deployedAt: string | null) => () => {
      reads += 1;
      return Response.json({ version: deployedAt ? '1.250' : null, deployedAt });
    };
    const { router } = render('/admin/terms', {
      'GET /api/version': version('2026-12-02T08:52:30.000Z'),
    });
    // Both from the server: "v1.250 02/12/2026 10:52", in the admin's time zone; "deployed" is
    // for screen readers only (D-286).
    const live = await screen.findByTestId('live-version');
    expect(live).toHaveTextContent('v1.250');
    expect(live.closest('header')).not.toBeNull();
    const time = document.querySelector('header time');
    expect(time).toHaveAttribute('datetime', '2026-12-02T08:52:30.000Z');
    expect(time).toHaveTextContent(deployedText('2026-12-02T08:52:30.000Z'));
    expect(time?.previousElementSibling).toHaveClass('sr-only');
    expect(time?.previousElementSibling).toHaveTextContent('deployed:');
    expect(deployedText('2026-12-02T08:52:30.000Z')).toMatch(/^02\/12\/2026 \d\d:\d\d$/);
    // Moving between pages keeps the same line: read once, never removed.
    await router.navigate('/admin/topics');
    await router.navigate('/admin/users');
    expect(screen.getByTestId('live-version')).toBe(live);
    expect(reads).toBe(1);
    cleanup();
    render('/admin/terms', { 'GET /api/version': version(null) });
    await waitFor(() => expect(reads).toBe(2));
    expect(screen.queryByText(/deployed:/)).toBeNull();
  });

  it("the app's logo, with Admin beside it: tapped, it plays and checks for a new version (D-286)", async () => {
    let reads = 0;
    render('/admin/terms', {
      'GET /api/version': () => {
        reads += 1;
        return Response.json({ version: null, deployedAt: null });
      },
    });
    const logo = await screen.findByRole('button', { name: 'FlipGloss Admin' });
    const header = logo.closest('header')!;
    expect(logo.closest('a')).toBeNull();
    // The sparkles (decorative) sit between the name and Admin in the text.
    expect(header).toHaveTextContent(/FlipGloss[^A-Za-z]*Admin/);
    expect(header.querySelector('.logo-name')).not.toHaveClass('is-playing');
    await waitFor(() => expect(reads).toBe(1));
    fireEvent.click(logo);
    expect(header.querySelector('.logo-name')).toHaveClass('is-playing');
  });

  it("top right: the Dashboard and the house on every page, icons only; the Dashboard's own is off on it (D-276)", async () => {
    const topBar = () => within(document.querySelector('header')!);
    render('/admin', { 'GET /api/admin/stats': () => new Response(null, { status: 500 }) });
    await waitFor(() =>
      expect(topBar().getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/'),
    );
    expect(topBar().getByRole('button', { name: 'Dashboard' })).toBeDisabled();
    // Icons, not words: the names are for screen readers (and the tooltip).
    expect(document.querySelector('header')!.textContent).not.toMatch(/Home|Dashboard|Menu/);
    expect(
      topBar().getByRole('button', { name: 'Admin menu' }).querySelector('svg'),
    ).not.toBeNull();
    cleanup();
    render('/admin/terms', {});
    await screen.findByRole('heading', { name: 'Terms', level: 1 });
    expect(topBar().getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(topBar().getByRole('link', { name: 'Home' })).toHaveAttribute('title', 'Home');
    fireEvent.click(topBar().getByRole('link', { name: 'Dashboard' }));
    expect(await topBar().findByRole('button', { name: 'Dashboard' })).toBeDisabled();
    expect(topBar().getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
  });

  it('a page opened by a link offers "← Back to" the page it came from; Back returns there (D-157)', async () => {
    const row = {
      termId: HE_ID,
      text: 'מילה',
      lang: 'he',
      dir: 'rtl',
      isCard: false,
      awaitingApproval: false,
      inSampleSet: false,
      multipleMeanings: false,
      topics: [],
      translationCounts: { en: 1 },
      glossLangs: [],
      hintCount: 0,
      savedCount: 0,
      updatedAt: 1,
    };
    render('/admin', {
      'GET /api/admin/stats': () =>
        Response.json({
          terms: {
            total: 1,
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
        }),
      'GET /api/admin/terms': () =>
        Response.json({ terms: [row], nextCursor: null, total: 1, pageSize: 50 }),
      [`GET /api/admin/terms/${HE_ID}`]: () =>
        Response.json({ ...TERM, termId: HE_ID, text: 'מילה', lang: 'he' }),
    });
    // The Dashboard has no back link of its own; its Terms tile opens Terms with one.
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: /^1\s*Terms$/ }));
    expect(await screen.findByRole('heading', { name: 'Terms', level: 1 })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
    // A term from the list: "← Back to Terms" instead of "All terms".
    fireEvent.click(await screen.findByRole('link', { name: 'מילה' }));
    const back = await screen.findByRole('button', { name: 'Back to Terms' });
    expect(screen.queryByRole('link', { name: 'All terms' })).toBeNull();
    // Back: Terms, still offering the way back to the Dashboard; then the Dashboard.
    fireEvent.click(back);
    expect(await screen.findByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Dashboard' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  });

  it('a page opened directly (or from the menu) has no "← Back to"; the editor keeps "All terms" (D-157)', async () => {
    render(`/admin/terms/${TERM_ID}`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    expect(await screen.findByRole('link', { name: '← All terms' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Users' }));
    expect(await screen.findByRole('heading', { name: 'Users', level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
  });

  it('dashboard: a page of another version than the live one says so, with Refresh', async () => {
    vi.stubEnv('VITE_APP_VERSION', '1.249');
    render('/admin', {
      'GET /api/admin/stats': () =>
        Response.json({
          terms: {
            total: 0,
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
        }),
      'GET /api/version': () =>
        Response.json({ version: '1.250', deployedAt: '2026-12-02T08:52:30.000Z' }),
    });
    expect(await screen.findByText('This page is v1.249, but v1.250 is live.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible();
    vi.unstubAllEnvs();
  });

  it('terms: the filters combine (multiple meanings, a gap, Card: No)', async () => {
    const urls: string[] = [];
    render('/admin/terms', {
      'GET /api/admin/terms': (_init, url) => {
        urls.push(url);
        return emptyList();
      },
    });
    fireEvent.change(await screen.findByLabelText('Multiple meanings'), {
      target: { value: 'true' },
    });
    fireEvent.change(screen.getByLabelText('Gaps'), { target: { value: 'not_playable:he' } });
    fireEvent.change(screen.getByLabelText('Card'), { target: { value: 'false' } });
    await waitFor(() => {
      const last = new URL(urls.at(-1) ?? '', 'http://x').searchParams;
      expect(last.get('multipleMeanings')).toBe('true');
      expect(last.get('gap')).toBe('not_playable:he');
      expect(last.get('isCard')).toBe('false');
    });
  });

  it('terms: Refresh reads the list again with the same filters and shows a term added since', async () => {
    const urls: string[] = [];
    let added = false;
    const row = {
      termId: HE_ID,
      text: 'מילה',
      lang: 'he',
      dir: 'rtl',
      isCard: false,
      awaitingApproval: false,
      inSampleSet: false,
      multipleMeanings: false,
      topics: [],
      translationCounts: { en: 1 },
      glossLangs: [],
      hintCount: 0,
      savedCount: 0,
      updatedAt: 1,
    };
    render('/admin/terms', {
      'GET /api/admin/terms': (_init, url) => {
        urls.push(url);
        return added
          ? Response.json({ terms: [row], nextCursor: null, total: 1, pageSize: 50 })
          : emptyList();
      },
    });
    fireEvent.change(await screen.findByLabelText('Card'), { target: { value: 'false' } });
    await waitFor(() =>
      expect(new URL(urls.at(-1) ?? '', 'http://x').searchParams.get('isCard')).toBe('false'),
    );
    expect(await screen.findByText('No terms match.')).toBeVisible();
    const before = urls.length;
    added = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('link', { name: 'מילה' })).toBeVisible();
    expect(urls.length).toBe(before + 1);
    expect(new URL(urls.at(-1) ?? '', 'http://x').searchParams.get('isCard')).toBe('false');
  });

  it('terms: a pasted ID is searched as it is, without the spaces around it', async () => {
    const urls: string[] = [];
    render('/admin/terms', {
      'GET /api/admin/terms': (_init, url) => {
        urls.push(url);
        return emptyList();
      },
    });
    const search = await screen.findByPlaceholderText('Text, translation or ID');
    fireEvent.change(search, { target: { value: ` ${TERM_ID} ` } });
    await waitFor(() =>
      expect(new URL(urls.at(-1) ?? '', 'http://x').searchParams.get('q')).toBe(TERM_ID),
    );
  });

  it('dashboard: "Other terms on no card" opens Terms filtered to them, whatever was left there (D-301)', async () => {
    const urls: string[] = [];
    render('/admin/terms', {});
    fireEvent.change(await screen.findByLabelText('Gaps'), { target: { value: 'no_meanings' } });
    cleanup();
    const { router } = render('/admin', {
      'GET /api/admin/stats': () =>
        Response.json({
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
        }),
      'GET /api/admin/terms': (_init, url) => {
        urls.push(url);
        return emptyList();
      },
    });
    fireEvent.click(await screen.findByRole('link', { name: /^2\s*Other terms on no card$/ }));
    expect(await screen.findByLabelText('Gaps')).toHaveValue('on_no_card');
    expect(screen.getByLabelText('Card')).toHaveValue('false');
    await waitFor(() => {
      const params = new URL(urls.at(-1) ?? '', 'http://x').searchParams;
      expect([params.get('gap'), params.get('isCard')]).toEqual(['on_no_card', 'false']);
    });
    // Changed there, then a term and back: the list as it was left, not the box's filter again.
    fireEvent.change(screen.getByLabelText('Gaps'), { target: { value: 'unused_meaning' } });
    expect(screen.getByRole('button', { name: 'Back to Dashboard' })).toBeVisible();
    act(() => void router.navigate('/admin/users'));
    act(() => void router.navigate(-1));
    expect(await screen.findByLabelText('Gaps')).toHaveValue('unused_meaning');
  });

  it('terms: a Gaps filter saved before the stored gaps were removed starts at Any (D-301)', async () => {
    window.sessionStorage.setItem(
      'myvocab.admin.terms',
      JSON.stringify({ gap: 'no_gloss:en', sort: 'updated' }),
    );
    const urls: string[] = [];
    render('/admin/terms', {
      'GET /api/admin/terms': (_init, url) => {
        urls.push(url);
        return emptyList();
      },
    });
    expect(await screen.findByLabelText('Gaps')).toHaveValue('');
    await waitFor(() => expect(urls.length).toBeGreaterThan(0));
    expect(new URL(urls.at(-1) ?? '', 'http://x').searchParams.get('gap')).toBeNull();
  });

  it('terms: coming back shows the list as it was left', async () => {
    render('/admin/terms', {});
    fireEvent.change(await screen.findByLabelText('Gaps'), { target: { value: 'unused_meaning' } });
    cleanup();
    render('/admin/terms', {});
    expect(await screen.findByLabelText('Gaps')).toHaveValue('unused_meaning');
  });

  it('terms: rows show the id, the counts and Card: No; bulk "Add to topic" sends the ticked terms', async () => {
    const posts: unknown[] = [];
    render('/admin/terms', {
      'GET /api/admin/topics/names': () =>
        Response.json({
          topics: [
            {
              id: 4,
              slug: 'home',
              name: 'Home',
              nameHe: null,
              isActive: true,
              sortOrder: 1,
              termCount: 0,
              excludesTopicId: null,
              builtin: false,
            },
          ],
        }),
      'GET /api/admin/terms': () =>
        Response.json({
          terms: [
            {
              termId: HE_ID,
              text: 'מילה',
              lang: 'he',
              dir: 'rtl',
              isCard: false,
              awaitingApproval: false,
              inSampleSet: false,
              multipleMeanings: false,
              topics: [],
              translationCounts: { en: 1 },
              glossLangs: [],
              hintCount: 0,
              savedCount: 3,
              updatedAt: 1,
            },
          ],
          nextCursor: null,
          total: 1,
          pageSize: 50,
        }),
      'POST /api/admin/terms/topics': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json({ changed: 1, unchanged: 0, skipped: 0 });
      },
    });
    const row = (await screen.findByRole('link', { name: 'מילה' })).closest('li')!;
    expect(within(row).getByText('Card: No')).toBeVisible();
    expect(within(row).getByText('Saved by 3')).toBeVisible();
    expect(within(row).getByText(HE_ID)).toBeVisible();
    fireEvent.click(within(row).getByRole('checkbox', { name: 'Select מילה' }));
    fireEvent.change(screen.getByLabelText('Topic', { selector: 'select:not([id])' }), {
      target: { value: '4' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add to topic' }));
    await waitFor(() => expect(posts).toEqual([{ termIds: [HE_ID], add: 4 }]));
    expect(await screen.findByText('1 changed, 0 already so')).toBeVisible();
  });

  it('New term: creates the term with its first meaning', async () => {
    const posts: unknown[] = [];
    render('/admin/terms/new', {
      'POST /api/admin/terms': (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(TERM, { status: 201 });
      },
    });
    fireEvent.change(await screen.findByLabelText('Text (front of the card)'), {
      target: { value: 'fork' },
    });
    const box = screen.getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מזלג-לדוגמה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('מזלג-לדוגמה')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Create and add another' }));
    await waitFor(() =>
      expect(posts).toEqual([
        {
          lang: 'en',
          text: 'fork',
          isCard: true,
          inSampleSet: false,
          topicIds: [],
          firstMeaning: { glosses: {}, translations: { he: ['מזלג-לדוגמה'] } },
        },
      ]),
    );
    // "Add another" keeps the page, empty and ready for the next term.
    expect(await screen.findByLabelText('Text (front of the card)')).toHaveValue('');
  });

  it('New term: the same letters as a term without vowels says to add vowels there first, with a link (D-269)', async () => {
    const message = '“קלמ” has the same letters without vowels: add vowels to it first';
    render('/admin/terms/new', {
      'POST /api/admin/terms': () =>
        Response.json(
          {
            error: {
              code: 'CONFLICT',
              message,
              details: {
                reason: 'same-letters',
                need: 'vowels-there',
                terms: [{ termId: TERM.termId, text: 'קלמ' }],
              },
            },
          },
          { status: 409 },
        ),
    });
    fireEvent.change(await screen.findByLabelText('Text (front of the card)'), {
      target: { value: 'קַלָּמ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create and add another' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole('link', { name: 'Open “קלמ”' })).toHaveAttribute(
      'href',
      `/admin/terms/${TERM.termId}`,
    );
  });

  it('New term: Create takes a translation still in its box, even while Enter is looking it up', async () => {
    const posts: { firstMeaning?: unknown }[] = [];
    const lookups: (() => void)[] = [];
    render('/admin/terms/new', {
      'GET /api/admin/terms/lookup': () =>
        new Promise<Response>((resolve) =>
          lookups.push(() => resolve(Response.json({ term: null }))),
        ),
      'POST /api/admin/terms': (init) => {
        posts.push(JSON.parse(String(init?.body)) as { firstMeaning?: unknown });
        return Response.json(TERM, { status: 201 });
      },
    });
    const text = await screen.findByLabelText('Text (front of the card)');
    fireEvent.change(text, { target: { value: 'fork' } });
    const box = screen.getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה-לדוגמה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Create and add another' }));
    await waitFor(() => expect(lookups).toHaveLength(2));
    // Create's own lookup answers first, Enter's only once the form is empty again.
    lookups[1]!();
    await waitFor(() =>
      expect(posts.map((b) => b.firstMeaning)).toEqual([
        { glosses: {}, translations: { he: ['מילה-לדוגמה'] } },
      ]),
    );
    await waitFor(() => expect(text).toHaveValue(''));
    await act(async () => {
      lookups[0]!();
      await Promise.resolve();
    });
    expect(box).toHaveValue('');
    expect(screen.queryByText('מילה-לדוגמה')).toBeNull();
  });

  it('New term: Create asks "Is it one of these?" for a typed translation that has meanings', async () => {
    const posts: { firstMeaning?: unknown }[] = [];
    render('/admin/terms/new', {
      'GET /api/admin/terms/lookup': () =>
        Response.json({
          term: {
            ...TERM.meanings[0]!.terms[0]!,
            meanings: [{ meaningId: MEANING_ID, glosses: { en: 'The fruit' }, terms: [] }],
          },
        }),
      'POST /api/admin/terms': (init) => {
        posts.push(JSON.parse(String(init?.body)) as { firstMeaning?: unknown });
        return Response.json(TERM, { status: 201 });
      },
    });
    fireEvent.change(await screen.findByLabelText('Text (front of the card)'), {
      target: { value: 'fork' },
    });
    const box = screen.getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create and add another' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1. The fruit')).toBeVisible();
    expect(posts).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'No, a new meaning' }));
    expect(await screen.findByText('מילה')).toBeVisible();
    expect(box).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Create and add another' }));
    await waitFor(() =>
      expect(posts.map((b) => b.firstMeaning)).toEqual([
        { glosses: {}, translations: { he: ['מילה'] } },
      ]),
    );
  });

  it('topics: the pairing lists topic names, "— (none)" first; an inactive topic has no badge (D-061)', async () => {
    const topic = (id: number, name: string, extra = {}) => ({
      id,
      slug: name.toLowerCase(),
      name,
      nameHe: null,
      isActive: true,
      sortOrder: id,
      termCount: 0,
      excludesTopicId: null,
      builtin: false,
      ...extra,
    });
    render('/admin/topics', {
      'GET /api/admin/topics': () =>
        Response.json({
          topics: [
            topic(1, 'Home', { excludesTopicId: 2 }),
            topic(2, 'Nature', { excludesTopicId: 1 }),
            topic(3, 'Travel', { isActive: false }),
          ],
        }),
    });
    const home = await screen.findByRole('combobox', { name: "Home: can't be combined with" });
    expect(
      within(home)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['— (none)', 'Nature', 'Travel']);
    expect(home).toHaveValue('2');
    expect(screen.getByRole('checkbox', { name: 'Travel active' })).not.toBeChecked();
    expect(screen.queryByText('Inactive')).not.toBeInTheDocument();
  });

  describe('topics: moving one with the arrows (D-076)', () => {
    const topic = (id: number, name: string) => ({
      id,
      slug: name.toLowerCase(),
      name,
      nameHe: null,
      isActive: true,
      sortOrder: id,
      termCount: 0,
      excludesTopicId: null,
      builtin: false,
    });
    const names = () =>
      [...document.querySelectorAll('ul[aria-label="Topics"] li[data-id]')].map(
        (li) => li.querySelector('p')?.textContent,
      );

    it('moves at once, before the server answers', async () => {
      let answer: (r: Response) => void = () => undefined;
      render('/admin/topics', {
        'GET /api/admin/topics': () =>
          Response.json({ topics: [topic(1, 'Home'), topic(2, 'Nature')] }),
        'PUT /api/admin/topics/order': () => new Promise<Response>((r) => (answer = r)),
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Home ↓' }));
      await waitFor(() => expect(names()).toEqual(['Nature', 'Home']));
      answer(Response.json({ topics: [topic(2, 'Nature'), topic(1, 'Home')] }));
    });

    it('goes back if the server refuses', async () => {
      let answer: (r: Response) => void = () => undefined;
      render('/admin/topics', {
        'GET /api/admin/topics': () =>
          Response.json({ topics: [topic(1, 'Home'), topic(2, 'Nature')] }),
        'PUT /api/admin/topics/order': () => new Promise<Response>((r) => (answer = r)),
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Home ↓' }));
      await waitFor(() => expect(names()).toEqual(['Nature', 'Home']));
      answer(Response.json({ error: { code: 'INTERNAL', message: 'nope' } }, { status: 500 }));
      await waitFor(() => expect(names()).toEqual(['Home', 'Nature']));
    });
  });

  it('settings: Save and Discard (top and bottom) are off until a value changes; Discard restores it (D-119, D-120)', async () => {
    render('/admin/settings', { 'GET /api/admin/settings': () => Response.json({}) });
    const field = (await screen.findByLabelText('Cards per practice: maximum')) as HTMLInputElement;
    const saves = screen.getAllByRole('button', { name: 'Save' });
    const discards = screen.getAllByRole('button', { name: 'Discard' });
    expect(saves).toHaveLength(2);
    expect(discards).toHaveLength(2);
    for (const b of [...saves, ...discards]) expect(b).toBeDisabled();
    const before = field.value;
    fireEvent.change(field, { target: { value: String(Number(before) + 1) } });
    for (const b of [...saves, ...discards]) expect(b).toBeEnabled();
    fireEvent.change(field, { target: { value: before } });
    for (const b of saves) expect(b).toBeDisabled();
    fireEvent.change(field, { target: { value: String(Number(before) + 2) } });
    fireEvent.click(discards[0]!);
    expect(field.value).toBe(before);
    for (const b of [...saves, ...discards]) expect(b).toBeDisabled();
  });

  it('settings: "Cards per practice: maximum" explains itself under the field', async () => {
    render('/admin/settings', { 'GET /api/admin/settings': () => Response.json({}) });
    const field = await screen.findByLabelText('Cards per practice: maximum');
    expect(field).toHaveAccessibleDescription(
      'The largest number allowed in the choices above. Settings won’t save if a choice is bigger.',
    );
  });

  it('settings: "Cloudflare plan" says it changes nothing in Cloudflare, only the limits shown', async () => {
    render('/admin/settings', { 'GET /api/admin/settings': () => Response.json({}) });
    const field = await screen.findByLabelText('Cloudflare plan');
    expect(field).toHaveAccessibleDescription(/changes nothing in Cloudflare/);
    expect(field).toHaveAccessibleDescription(/so Usage and Backups use its limits/);
  });
});

describe('the daily database limit (D-304)', () => {
  it('a red banner above the page says the app is down for everyone until when; the page says it too', async () => {
    const resetsAt = Date.now() + 45 * 60_000;
    const limited = () =>
      Response.json(
        {
          error: {
            code: 'DAILY_LIMIT',
            message: 'Today’s database limit is used up.',
            details: { limit: 'reads', resetsAt },
          },
        },
        { status: 503 },
      );
    render('/admin/terms', { 'GET /api/admin/terms': limited });
    const time = new Date(resetsAt).toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
    const banner = await screen.findByTestId('daily-limit-banner');
    expect(banner).toHaveTextContent(
      `The free plan’s daily database reads are used up, so the app is unavailable to everyone, learners too, until ${time} (00:00 UTC).`,
    );
    expect(
      await screen.findByText(
        `Today’s database limit is used up: this page works again at ${time}.`,
      ),
    ).toBeVisible();
  });

  it('no banner while nothing met the limit', async () => {
    render('/admin/terms', {});
    await screen.findByRole('heading', { name: 'Terms', level: 1 });
    expect(screen.queryByTestId('daily-limit-banner')).toBeNull();
  });
});
