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
      terms: [{ termId: HE_ID, lang: 'he', text: 'מילה', isCard: false, awaitingApproval: false }],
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
      'GET /api/admin/terms': emptyList,
      ...routes,
    },
    user,
  );
  return renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [path]);
}

/** The editor's sections start closed (D-150): open them all. */
async function expandAll() {
  fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
}

/** A language button of "Show the back in", in the term header (D-153). */
const backIn = (name: string) =>
  within(screen.getByRole('group', { name: 'Show the back in' })).getByRole('button', {
    name: new RegExp(`^${name},`),
  });

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('AdminApp', () => {
  it('shows "Admins only" to non-admins', async () => {
    render('/admin', {}, TEST_USER);
    expect(await screen.findByRole('heading', { name: 'Admins only' })).toBeVisible();
  });

  it('every page: the live version and when it was deployed, under the name in the top bar (D-221)', async () => {
    let reads = 0;
    const version = (deployedAt: string | null) => () => {
      reads += 1;
      return Response.json({ version: deployedAt ? '1.250' : null, deployedAt });
    };
    const { router } = render('/admin/terms', {
      'GET /api/version': version('2026-12-02T08:52:30.000Z'),
    });
    // Both from the server: "v1.250 (deployed: 02/12/2026 10:52)", in the admin's time zone.
    const live = await screen.findByTestId('live-version');
    expect(live).toHaveTextContent('v1.250');
    expect(live.closest('header')).not.toBeNull();
    const time = document.querySelector('header time');
    expect(time).toHaveAttribute('datetime', '2026-12-02T08:52:30.000Z');
    expect(time?.parentElement).toHaveTextContent(
      `(deployed: ${deployedText('2026-12-02T08:52:30.000Z')})`,
    );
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

  it('top right: "← Home" (the app) on the Dashboard, "← Dashboard" on every other page', async () => {
    const topBar = () => within(document.querySelector('header')!);
    render('/admin', { 'GET /api/admin/stats': () => new Response(null, { status: 500 }) });
    await waitFor(() =>
      expect(topBar().getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/'),
    );
    cleanup();
    render('/admin/terms', {});
    await screen.findByRole('heading', { name: 'Terms', level: 1 });
    expect(topBar().queryByRole('link', { name: 'Home' })).toBeNull();
    fireEvent.click(topBar().getByRole('link', { name: 'Dashboard' }));
    // On the Dashboard now: the button leads to the app again.
    expect(await topBar().findByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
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
    render(`/admin/terms/${TERM_ID}/old`, {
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
        }),
      'GET /api/version': () =>
        Response.json({ version: '1.250', deployedAt: '2026-12-02T08:52:30.000Z' }),
    });
    expect(await screen.findByText('This page is v1.249, but v1.250 is live.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible();
    vi.unstubAllEnvs();
  });

  it('editor: Cancel next to Save puts the term box back to what is saved', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const text = await screen.findByLabelText('Text (front of the card)');
    const box = text.closest('section')!;
    const cancel = within(box).getByRole('button', { name: 'Cancel' });
    expect(cancel).toBeDisabled();
    fireEvent.change(text, { target: { value: 'sample-term-edited' } });
    fireEvent.click(within(box).getByRole('radio', { name: 'Card: No' }));
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    expect(text).toHaveValue('sample-term');
    expect(within(box).getByRole('radio', { name: 'Card: Yes' })).toBeChecked();
    expect(cancel).toBeDisabled();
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
    fireEvent.change(screen.getByLabelText('Gaps'), { target: { value: 'no_translation:he' } });
    fireEvent.change(screen.getByLabelText('Card'), { target: { value: 'false' } });
    await waitFor(() => {
      const last = new URL(urls.at(-1) ?? '', 'http://x').searchParams;
      expect(last.get('multipleMeanings')).toBe('true');
      expect(last.get('gap')).toBe('no_translation:he');
      expect(last.get('isCard')).toBe('false');
    });
  });

  it('terms: coming back shows the list as it was left', async () => {
    render('/admin/terms', {});
    fireEvent.change(await screen.findByLabelText('Gaps'), { target: { value: 'no_hints' } });
    cleanup();
    render('/admin/terms', {});
    expect(await screen.findByLabelText('Gaps')).toHaveValue('no_hints');
  });

  it('terms: rows show the id, the counts and Card: No; bulk "Add to topic" sends the ticked terms', async () => {
    const posts: unknown[] = [];
    render('/admin/terms', {
      'GET /api/admin/topics': () =>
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

  it('editor: a closed meaning links the terms on it, with a way back; open, the links go (D-151)', async () => {
    const he: AdminTerm = {
      ...TERM,
      termId: HE_ID,
      text: 'מילה',
      lang: 'he',
      isCard: false,
      meanings: [
        {
          ...TERM.meanings[0]!,
          terms: [
            {
              termId: TERM_ID,
              lang: 'en',
              text: 'sample-term',
              isCard: true,
              awaitingApproval: false,
            },
          ],
        },
      ],
    };
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      [`GET /api/admin/terms/${HE_ID}`]: () => Response.json(he),
    });
    const links = await screen.findByRole('navigation', { name: 'Same meaning · Meaning 1' });
    // No strip under the title any more: the links are in the meaning's row.
    expect(within(screen.getByTestId('meaning-1')).getByRole('navigation')).toBe(links);
    // A grey chip (Card: No) says so: in its tooltip, and once in the link's name.
    const grey = within(links).getByRole('link', { name: /^מילה\s*he\s*Card: No$/ });
    expect(grey.parentElement).toHaveAttribute(
      'title',
      'Card: No\nAn edit to this meaning changes it for these terms too.',
    );
    // Open, the section's own chips link the terms: the row's links go.
    fireEvent.click(screen.getByRole('button', { name: /^Meaning 1/ }));
    expect(screen.queryByRole('navigation', { name: 'Same meaning · Meaning 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Meaning 1/ }));
    // Opened directly: only "All terms".
    expect(screen.queryByRole('button', { name: /Back to/ })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Same meaning · Meaning 1' })).getByRole(
        'link',
        { name: /מילה/ },
      ),
    );
    expect(await screen.findByRole('heading', { name: 'מילה', level: 1 })).toBeVisible();
    // Card: Yes: nothing to explain.
    const card = within(
      screen.getByRole('navigation', { name: 'Same meaning · Meaning 1' }),
    ).getByRole('link', { name: /^sample-term\s*en$/ });
    expect(card).toHaveAttribute('href', `/admin/terms/${TERM_ID}/old`);
    expect(card.parentElement).not.toHaveAttribute('title');
    fireEvent.click(screen.getByRole('button', { name: 'Back to “sample-term”' }));
    expect(await screen.findByRole('heading', { name: 'sample-term', level: 1 })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Back to/ })).toBeNull();
  });

  it('editor: no links in the row when no other term shares the meaning', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () =>
        Response.json({ ...TERM, meanings: [{ ...TERM.meanings[0]!, terms: [] }] }),
    });
    expect(await screen.findByRole('heading', { name: 'sample-term', level: 1 })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: /Same meaning/ })).toBeNull();
  });

  it('editor: the term box, the id, a meaning with its gloss and chips', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    expect(await screen.findByRole('heading', { name: 'sample-term', level: 1 })).toBeVisible();
    expect(screen.getAllByText(TERM_ID)[0]).toBeVisible();
    expect(screen.getByText('Saved by 2 learners')).toBeVisible();
    expect(screen.getByText(/language is fixed after creation/)).toBeVisible();
    expect(screen.getByText('A synthetic warning')).toBeVisible();
    const meaning = screen.getByTestId('meaning-1');
    // The preview opens on Hebrew: the English gloss is on the English card only (D-153).
    expect(within(meaning).getByText('A synthetic gloss')).not.toBeVisible();
    fireEvent.click(backIn('English'));
    expect(within(meaning).getByText('A synthetic gloss')).toBeVisible();
    fireEvent.click(backIn('Hebrew'));
    // The Hebrew translation is a term of its own (Card: No), opened with ↗.
    expect(within(meaning).getByRole('link', { name: 'Open “מילה”' })).toHaveAttribute(
      'href',
      `/admin/terms/${HE_ID}/old`,
    );
    // Its tooltip: why it is grey, then its id.
    expect(within(meaning).getByTitle(`Card: No ${HE_ID}`, { exact: true })).toHaveAttribute(
      'title',
      `Card: No\n${HE_ID}`,
    );
    expect(within(meaning).getByRole('heading', { name: 'Hints' })).toBeVisible();
    expect(within(meaning).getByRole('heading', { name: 'Other synonyms' })).toBeVisible();
  });

  it('a hint change saves with the term version; a 409 reloads the term and says why', async () => {
    let version = 1;
    const patches: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () =>
        Response.json(
          version === 1
            ? TERM
            : {
                ...TERM,
                version: 2,
                meanings: [{ ...TERM.meanings[0]!, hints: ['Changed elsewhere.'] }],
              },
        ),
      [`PATCH /api/admin/terms/${TERM_ID}/meanings/${MEANING_ID}`]: (init) => {
        patches.push(JSON.parse(String(init?.body)));
        version = 2;
        return Response.json(
          { error: { code: 'CONFLICT', message: 'stale', details: { reason: 'stale' } } },
          { status: 409 },
        );
      },
    });
    await expandAll();
    const hints = (await screen.findByRole('heading', { name: 'Hints' })).closest('section')!;
    const input = within(hints).getByLabelText('Add to hints and press Enter');
    fireEvent.change(input, { target: { value: 'Second hint.' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(patches).toEqual([{ version: 1, hints: ['First hint.', 'Second hint.'] }]),
    );
    expect(
      await screen.findByText(
        'This term was changed by someone else. Your last change was not saved.',
      ),
    ).toBeVisible();
    expect(await screen.findByText('Changed elsewhere.')).toBeVisible();
  });

  it('typing a translation and Enter adds it to the meaning (found or created)', async () => {
    const posts: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      [`POST /api/admin/meanings/${MEANING_ID}/terms`]: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json({ termId: HE_ID, created: true }, { status: 201 });
      },
    });
    await expandAll();
    const box = await screen.findByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה-חדשה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(posts).toEqual([{ lang: 'he', text: 'מילה-חדשה' }]));
    expect(await screen.findByText('“מילה-חדשה” created (Card: No)')).toBeVisible();
  });

  it('the guard: a term with meanings typed into an empty meaning offers to join one', async () => {
    const empty: AdminTerm = {
      ...TERM,
      meanings: [{ ...TERM.meanings[0]!, terms: [], glosses: {} }],
    };
    const calls: string[] = [];
    const OTHER = '44444444-4444-4444-8444-444444444444';
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(empty),
      'GET /api/admin/terms/lookup': () =>
        Response.json({
          term: {
            ...TERM.meanings[0]!.terms[0]!,
            meanings: [{ meaningId: OTHER, glosses: { en: 'The fruit' }, terms: [] }],
          },
        }),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        calls.push(`join ${String(init?.body)}`);
        return Response.json(empty, { status: 201 });
      },
      [`DELETE /api/admin/terms/${TERM_ID}/meanings/${MEANING_ID}`]: () => {
        calls.push('drop empty');
        return Response.json(empty);
      },
    });
    await expandAll();
    const box = await screen.findByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1. The fruit')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this meaning' }));
    await waitFor(() => expect(calls).toEqual([`join {"meaningId":"${OTHER}"}`, 'drop empty']));
  });

  it('"+ Add a meaning" opens one draft under the heading; Enter adds chips there and saves nothing; Cancel leaves nothing (D-147, D-148)', async () => {
    const posts: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      'GET /api/admin/terms/lookup': () => Response.json({ term: null }),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(TERM, { status: 201 });
      },
    });
    const add = await screen.findByRole('button', { name: '+ Add a meaning' });
    fireEvent.click(add);
    const draft = screen.getByTestId('meaning-new');
    expect(within(draft).getByRole('heading', { name: 'New meaning' })).toHaveFocus();
    // It comes before the saved meanings, right under the button.
    expect(
      draft.compareDocumentPosition(screen.getByTestId('meaning-1')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Save meaning (top and bottom) is off until there is a gloss or a translation.
    const saves = within(draft).getAllByRole('button', { name: 'Save meaning' });
    expect(saves).toHaveLength(2);
    saves.forEach((b) => expect(b).toBeDisabled());
    // Not on the Hebrew card yet: only the Hebrew row; the English synonyms come once it is (D-154).
    const synonyms = within(draft).getByRole('combobox', {
      name: 'Add to English synonyms',
      hidden: true,
    });
    expect(synonyms).not.toBeVisible();
    const box = within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'חדש' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await within(draft).findByText('חדש')).toBeVisible();
    saves.forEach((b) => expect(b).toBeEnabled());
    expect(synonyms).toBeVisible();
    fireEvent.click(add);
    expect(screen.getAllByTestId('meaning-new')).toHaveLength(1);
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Cancel' })[0]!);
    expect(screen.queryByTestId('meaning-new')).toBeNull();
    expect(posts).toEqual([]);
  });

  it('Save meaning sends the whole draft in one step, with text typed but not added; it shows last (D-148)', async () => {
    const NEW_MEANING = '55555555-5555-4555-8555-555555555555';
    const NEW_HE = '66666666-6666-4666-8666-666666666666';
    const saved: AdminTerm = {
      ...TERM,
      meanings: [
        ...TERM.meanings,
        {
          meaningId: NEW_MEANING,
          version: 1,
          glosses: {},
          terms: [
            { termId: NEW_HE, lang: 'he', text: 'חדש', isCard: false, awaitingApproval: false },
          ],
          hints: [],
          otherSynonyms: [],
        },
      ],
    };
    const posts: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(posts.length ? saved : TERM),
      'GET /api/admin/terms/lookup': () => Response.json({ term: null }),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(saved, { status: 201 });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    const draft = screen.getByTestId('meaning-new');
    // Typed only, no Enter: that alone turns Save meaning on, and is saved.
    fireEvent.change(within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' }), {
      target: { value: 'חדש' },
    });
    fireEvent.change(within(draft).getByRole('textbox', { name: 'Add the Hebrew gloss' }), {
      target: { value: 'פירוש' },
    });
    // The term's own-language lists are in the draft too: one added, one only typed.
    fireEvent.change(within(draft).getByLabelText('Add to hints and press Enter'), {
      target: { value: 'A **bold** hint.' },
    });
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Add to draft' })[1]!);
    expect(
      await within(draft).findByRole('button', { name: 'Edit “A **bold** hint.”' }),
    ).toBeVisible();
    fireEvent.change(within(draft).getByLabelText('Add to other synonyms and press Enter'), {
      target: { value: 'loosely' },
    });
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Save meaning' })[1]!);
    await waitFor(() =>
      expect(posts).toEqual([
        {
          meaning: {
            glosses: { he: 'פירוש' },
            translations: { he: ['חדש'] },
            hints: ['A **bold** hint.'],
            otherSynonyms: ['loosely'],
          },
        },
      ]),
    );
    expect(await screen.findByTestId('meaning-2')).toHaveTextContent('חדש');
    expect(screen.queryByTestId('meaning-new')).toBeNull();
    expect(await screen.findByText('Meaning saved')).toBeVisible();
    // The new meaning stays open, to keep working on it (D-150).
    expect(screen.getByRole('button', { name: /^Meaning 2/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('the guard in a draft meaning: joining saves only the join, and asks first when the draft has more (D-148)', async () => {
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const posts: string[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      'GET /api/admin/terms/lookup': () =>
        Response.json({
          term: {
            ...TERM.meanings[0]!.terms[0]!,
            meanings: [{ meaningId: OTHER, glosses: { en: 'The fruit' }, terms: [] }],
          },
        }),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        posts.push(String(init?.body));
        return Response.json(TERM, { status: 201 });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    let draft = screen.getByTestId('meaning-new');
    let box = within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    let dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this meaning' }));
    await waitFor(() => expect(posts).toEqual([`{"meaningId":"${OTHER}"}`]));
    await waitFor(() => expect(screen.queryByTestId('meaning-new')).toBeNull());
    expect(screen.getByText('Joined the existing meaning')).toBeVisible();

    // With a gloss in the draft too: joining would drop it, so it asks; Cancel keeps the draft.
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    draft = screen.getByTestId('meaning-new');
    fireEvent.change(within(draft).getByRole('textbox', { name: 'Add the Hebrew gloss' }), {
      target: { value: 'פירוש' },
    });
    box = within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' });
    fireEvent.change(box, { target: { value: 'מילה' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this meaning' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Join that meaning and drop this draft?')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByTestId('meaning-new')).toBeVisible();
    expect(posts).toHaveLength(1);
  });

  it('the guard on Save meaning: a typed translation with meanings asks first; "a new meaning" keeps it (D-148)', async () => {
    const OTHER = '44444444-4444-4444-8444-444444444444';
    const posts: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      'GET /api/admin/terms/lookup': () =>
        Response.json({
          term: {
            ...TERM.meanings[0]!.terms[0]!,
            meanings: [{ meaningId: OTHER, glosses: { en: 'The fruit' }, terms: [] }],
          },
        }),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(TERM, { status: 201 });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    const draft = screen.getByTestId('meaning-new');
    fireEvent.change(within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' }), {
      target: { value: 'מילה' },
    });
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Save meaning' })[0]!);
    const dialog = await screen.findByRole('dialog');
    expect(posts).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'No, a new meaning' }));
    expect(await within(draft).findByText('מילה')).toBeVisible();
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Save meaning' })[0]!);
    await waitFor(() =>
      expect(posts).toEqual([
        { meaning: { glosses: {}, translations: { he: ['מילה'] }, hints: [], otherSynonyms: [] } },
      ]),
    );
  });

  it('leaving with unsaved changes asks first: Stay keeps them, Leave goes (D-147)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const back = await screen.findByRole('link', { name: '← All terms' });
    // Nothing unsaved: no question.
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { name: 'Terms', level: 1 })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const text = await screen.findByLabelText('Text (front of the card)');
    fireEvent.change(text, { target: { value: 'sample-term-edited' } });
    fireEvent.click(screen.getByRole('link', { name: '← All terms' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Leave without saving?')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(text).toHaveValue('sample-term-edited');

    // An open draft meaning counts too.
    fireEvent.click(within(text.closest('section')!).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    fireEvent.click(screen.getByRole('link', { name: '← All terms' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { name: 'Terms', level: 1 })).toBeVisible();
  });

  it('literally is a draft: ticking and unticking keeps the text, Cancel restores, Save sends one change (D-140)', async () => {
    const patches: unknown[] = [];
    const withLiteral = { ...TERM, literal: { he: ['מילה-במילה'] } };
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(withLiteral),
      [`PATCH /api/admin/terms/${TERM_ID}`]: (init) => {
        patches.push(JSON.parse(String(init?.body)));
        return Response.json({ ...TERM, version: 2, literalSameAsTranslation: ['he'] });
      },
    });
    await expandAll();
    const same = await screen.findByRole('checkbox', { name: /Same as the translation/ });
    expect(screen.getByText('מילה-במילה')).toBeVisible();
    const section = screen.getByRole('region', { name: 'Literally' });
    // It says it is a draft, and its add button says so too.
    const note = within(section).getByTestId('literal-draft-note');
    expect(note).toHaveTextContent('Changes here are kept as a draft until you click Save below.');
    expect(within(note).getByText('Save').tagName).toBe('STRONG');
    expect(within(section).getByRole('button', { name: 'Add to draft' })).toBeVisible();
    expect(within(section).queryByRole('button', { name: 'Add' })).toBeNull();
    const save = within(section).getByRole('button', { name: 'Save' });
    const cancel = within(section).getByRole('button', { name: 'Cancel' });
    expect(save).toBeDisabled();

    // Tick, then untick: nothing is sent, and the literal translation is still there.
    fireEvent.click(same);
    expect(screen.getByText('The card shows “Trans. + literal”.')).toBeVisible();
    expect(screen.queryByText('מילה-במילה')).toBeNull();
    fireEvent.click(same);
    expect(screen.getByText('מילה-במילה')).toBeVisible();
    expect(patches).toEqual([]);

    // Tick, then Cancel: back to what is saved.
    fireEvent.click(same);
    expect(save).toBeEnabled();
    fireEvent.click(cancel);
    expect(same).not.toBeChecked();
    expect(screen.getByText('מילה-במילה')).toBeVisible();
    expect(patches).toEqual([]);

    // Tick, then Save: one change, the literal entries replaced by the flag.
    fireEvent.click(same);
    fireEvent.click(save);
    await waitFor(() =>
      expect(patches).toEqual([{ version: 1, literal: {}, literalSameAsTranslation: ['he'] }]),
    );
    expect(await screen.findByText('The card shows “Trans. + literal”.')).toBeVisible();
  });

  it('preview: opens on the other language; the term’s own language comes last', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    const picker = await screen.findByRole('group', { name: 'Show the back in' });
    const hebrew = within(picker).getByRole('button', { name: 'Hebrew, ready' });
    const english = within(picker).getByRole('button', { name: 'English, ready' });
    expect(within(picker).getAllByRole('button')).toEqual([hebrew, english]);
    expect(hebrew).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'English → Hebrew · Translation' })).toBeVisible();
  });

  /** The inside of one preview frame ("Front" or "Back"), as on a phone (D-141). */
  const side = async (title: 'Front' | 'Back') => {
    const frame = await screen.findByTitle<HTMLIFrameElement>(title);
    return within(frame.contentDocument!.body);
  };

  it('preview: both sides start as a new card; then the back flips and the hints uncover together (D-141)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    expect(await screen.findByText('Front', { selector: 'figcaption' })).toBeVisible();
    expect(screen.getByText('Back', { selector: 'figcaption' })).toBeVisible();
    const front = await side('Front');
    const back = await side('Back');
    expect(await front.findByTestId('front-text')).toHaveTextContent('sample-term');
    // The start: the hints under their cover, and the back frame still on the front.
    expect(front.getByRole('button', { name: 'Tap to see hints' })).toBeVisible();
    expect(await back.findByTestId('flip-card')).toHaveAttribute('data-side', 'front');
    // Then both at once: the back frame turns, and the cover over the front's hints goes.
    await waitFor(() => expect(back.getByTestId('flip-card')).toHaveAttribute('data-side', 'back'));
    expect(front.queryByRole('button', { name: 'Tap to see hints' })).toBeNull();
    const frontFace = (
      await screen.findByTitle<HTMLIFrameElement>('Front')
    ).contentDocument!.querySelector<HTMLElement>('.flip-card__front')!;
    expect(within(frontFace).getByText('First hint.')).toBeVisible();
    expect(await back.findByText('מילה')).toBeVisible();
    // As in a practice, the hints can be covered again.
    fireEvent.click(front.getByRole('button', { name: 'Hide hints' }));
    expect(front.getByRole('button', { name: 'Tap to see hints' })).toBeVisible();
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
  });

  it('preview: a gloss being typed shows on the card, with the unsaved note (D-141)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    fireEvent.click(await screen.findByRole('button', { name: 'English, ready' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit the English gloss' }));
    const box = screen.getByRole('textbox', { name: 'Edit the English gloss' });
    fireEvent.change(box, { target: { value: 'Typed, not saved' } });
    const back = await side('Back');
    expect(await back.findByText('Typed, not saved')).toBeVisible();
    expect(back.queryByText('A synthetic gloss')).toBeNull();
    expect(screen.getByTestId('preview-unsaved')).toHaveTextContent(
      'Includes unsaved changes: save them for learners to see this card.',
    );
    // Cancel: back to what is saved, and the note goes (its room stays, so nothing moves).
    fireEvent.click(within(box.parentElement!).getByRole('button', { name: 'Cancel' }));
    expect(await back.findByText('A synthetic gloss')).toBeVisible();
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
  });

  it('✕ deletes a gloss at once; Undo, in its place, puts it back (D-158, D-174)', async () => {
    const patches: unknown[] = [];
    let current: AdminTerm = TERM;
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(current),
      [`PATCH /api/admin/meanings/${MEANING_ID}`]: (init) => {
        const body = JSON.parse(String(init?.body)) as {
          version: number;
          glosses: Record<string, string | null>;
        };
        patches.push(body);
        const m = current.meanings[0]!;
        const glosses = { ...m.glosses };
        for (const [k, v] of Object.entries(body.glosses)) {
          if (v === null) delete glosses[k];
          else glosses[k] = v;
        }
        current = { ...current, meanings: [{ ...m, glosses, version: m.version + 1 }] };
        return Response.json({ termIds: [TERM_ID] });
      },
    });
    await expandAll();
    fireEvent.click(await screen.findByRole('button', { name: 'English, ready' }));
    const meaning = screen.getByTestId('meaning-1');
    fireEvent.click(within(meaning).getByRole('button', { name: 'Delete the English gloss' }));
    // The gloss's line says so, with Undo where ✕ was (not a message at the bottom), focused.
    const removed = await within(meaning).findByTestId('gloss-removed');
    expect(removed).toHaveTextContent('Deleted the English gloss');
    const undo = within(removed).getByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    expect(within(meaning).queryByRole('button', { name: 'Delete the English gloss' })).toBeNull();
    fireEvent.click(undo);
    expect(await within(meaning).findByText('A synthetic gloss')).toBeVisible();
    // The Undo goes with the version the delete left, so it isn't refused as stale.
    expect(patches).toEqual([
      { version: 1, glosses: { en: null } },
      { version: 2, glosses: { en: 'A synthetic gloss' } },
    ]);
  });

  it('preview: the New meaning draft shows on the card as the last meaning, typed text included (D-148)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
    const draft = screen.getByTestId('meaning-new');
    // Typed only, not added: on the card as it will be once saved.
    fireEvent.change(within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' }), {
      target: { value: 'מילה-נוספת' },
    });
    const back = await side('Back');
    expect(await back.findByText(/מילה-נוספת/)).toBeVisible();
    expect(back.getByText(/מילה(?!-)/)).toBeVisible();
    expect(screen.getByTestId('preview-unsaved')).toHaveTextContent('Includes unsaved changes');
    // Cancel: the card is back to what is saved.
    fireEvent.click(within(draft).getAllByRole('button', { name: 'Cancel' })[0]!);
    await waitFor(() => expect(back.queryByText(/מילה-נוספת/)).toBeNull());
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
  });

  it('preview: a translation being typed in a saved meaning shows on the card before it is added (D-152)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const box = within(screen.getByTestId('meaning-1')).getByRole('combobox', {
      name: 'Add to Hebrew translations',
    });
    fireEvent.change(box, { target: { value: 'מילה-נוספת' } });
    const back = await side('Back');
    expect(await back.findByText(/מילה-נוספת/)).toBeVisible();
    expect(back.getByText(/מילה(?!-)/)).toBeVisible();
    expect(screen.getByTestId('preview-unsaved')).toHaveTextContent('Includes unsaved changes');
    // Text already on the row isn't new: nothing unsaved.
    fireEvent.change(box, { target: { value: 'מילה' } });
    await waitFor(() => expect(back.queryByText(/מילה-נוספת/)).toBeNull());
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
    // Emptied: the card is back to what is saved.
    fireEvent.change(box, { target: { value: 'עוד' } });
    expect(await back.findByText(/עוד/)).toBeVisible();
    fireEvent.change(box, { target: { value: '' } });
    await waitFor(() => expect(back.queryByText(/עוד/)).toBeNull());
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
  });

  it('sections start closed, each row summing up what is inside, with its warnings (D-150)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    const details = await screen.findByRole('button', { name: /^Term details/ });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    expect(details).toHaveTextContent('sample-term · Card: Yes · Sample set');
    const meaning = screen.getByRole('button', { name: /^Meaning 1/ });
    expect(meaning).toHaveAttribute('aria-expanded', 'false');
    // The row follows the preview's card (D-153): Hebrew first, then English.
    // Its terms are beside the title, so the summary is under them, as the button's description.
    expect(meaning).toHaveAccessibleDescription('Hebrew: no gloss · Hints: 1');
    expect(meaning).not.toHaveTextContent('Hebrew');
    const links = screen.getByRole('navigation', { name: 'Same meaning · Meaning 1' });
    const summary = screen.getByText(/no gloss · Hints: 1/);
    expect(links.compareDocumentPosition(summary)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // A click on the summary opens the section too.
    fireEvent.click(summary);
    expect(meaning).toHaveAttribute('aria-expanded', 'true');
    expect(meaning).not.toHaveAccessibleDescription();
    fireEvent.click(meaning);
    // The synthetic warning points at meanings[0].
    expect(meaning).toHaveAccessibleName(/1 warning/);
    expect(details).not.toHaveAccessibleName(/warning/);
    expect(screen.getByRole('button', { name: /^Literally/ })).toHaveTextContent('Literally—');
    // Closed: the fields are hidden.
    expect(screen.queryByRole('combobox', { name: 'Add to Hebrew translations' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove from this term' })).toBeNull();
    fireEvent.click(backIn('English'));
    // No other term on the English card: the summary is beside the title.
    expect(meaning).toHaveTextContent('English: “A synthetic gloss” · Hints: 1');
    expect(meaning).not.toHaveTextContent('Hebrew');
  });

  it('the row opens and closes its section; Expand all / Collapse all (D-150)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    const meaning = await screen.findByRole('button', { name: /^Meaning 1/ });
    fireEvent.click(meaning);
    expect(meaning).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByText(/no gloss/)).toBeNull(); // the summary goes while open
    expect(screen.getByRole('combobox', { name: 'Add to Hebrew translations' })).toBeVisible();
    // "Remove from this term" is inside the section.
    expect(screen.getByRole('button', { name: 'Remove from this term' })).toBeVisible();
    fireEvent.click(meaning);
    expect(meaning).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('combobox', { name: 'Add to Hebrew translations' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    for (const name of [/^Term details/, /^Meaning 1/, /^Literally/])
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    for (const name of [/^Term details/, /^Meaning 1/, /^Literally/])
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
  });

  it('hint rows bold the term as typed, before it is saved (D-175)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const hints = (await screen.findByRole('heading', { name: 'Hints' })).closest('section')!;
    const row = within(hints).getAllByRole('listitem')[0]!;
    expect(row).toHaveTextContent('Term not found');
    fireEvent.change(screen.getByLabelText('Text (front of the card)'), {
      target: { value: 'first hint' },
    });
    expect(within(row).getByText('First hint').tagName).toBe('STRONG');
    expect(row).not.toHaveTextContent('Term not found');
  });

  it('closing a section keeps what was typed, and its row says "unsaved" (D-150)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    const details = await screen.findByRole('button', { name: /^Term details/ });
    fireEvent.click(details);
    expect(details).not.toHaveTextContent('unsaved');
    const text = screen.getByLabelText('Text (front of the card)');
    fireEvent.change(text, { target: { value: 'sample-term-edited' } });
    fireEvent.click(details);
    expect(details).toHaveTextContent('unsaved');
    fireEvent.click(details);
    expect(screen.getByLabelText('Text (front of the card)')).toHaveValue('sample-term-edited');
  });

  it('↑ ↓ reorder meanings from the closed rows (D-150)', async () => {
    const SECOND = '77777777-7777-4777-8777-777777777777';
    const two: AdminTerm = {
      ...TERM,
      meanings: [
        TERM.meanings[0]!,
        { ...TERM.meanings[0]!, meaningId: SECOND, terms: [], glosses: { he: 'שני' }, hints: [] },
      ],
    };
    const orders: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(two),
      [`PUT /api/admin/terms/${TERM_ID}/meanings/order`]: (init) => {
        orders.push(JSON.parse(String(init?.body)));
        return Response.json(two);
      },
    });
    expect(await screen.findByRole('button', { name: /^Meaning 2/ })).toHaveTextContent(
      'Hebrew: “שני”',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move meaning 1 down' }));
    await waitFor(() => expect(orders).toEqual([{ meaningIds: [SECOND, MEANING_ID] }]));
    expect(screen.getByRole('button', { name: /^Meaning 1/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('preview: a line says who plays the card, following the term box; no explanatory lines (D-151)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    const play = await screen.findByTestId('preview-play');
    expect(play).toHaveTextContent('In practices: Yes · Guests: Yes · Topics: none');
    expect(screen.queryByText(/A learner can see this term/)).toBeNull();
    expect(screen.queryByText(/The back shows/)).toBeNull();
    expect(screen.getByTestId('preview-unsaved')).toBeEmptyDOMElement();
    // Card: No, not saved yet: the line follows, with the unsaved note.
    fireEvent.click(screen.getByRole('button', { name: /^Term details/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'Card: No' }));
    expect(play).toHaveTextContent('In practices: No (Card: No) · Guests: Yes');
    expect(screen.getByTestId('preview-unsaved')).toHaveTextContent('Includes unsaved changes');
  });

  it('the editor shows only the fields of the card chosen in the header; hidden ones keep their text (D-153)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json({ ...TERM, warnings: [] }),
    });
    await expandAll();
    const meaning = screen.getByTestId('meaning-1');
    const glossOf = (lang: string) =>
      within(meaning).getByRole('button', {
        name: new RegExp(`^(Edit|Add) the ${lang} gloss`),
        hidden: true,
      });
    // Hebrew (the translation card): its gloss and translations, the synonyms and lists, Literally.
    expect(backIn('Hebrew')).toHaveAttribute('aria-pressed', 'true');
    expect(glossOf('Hebrew')).toBeVisible();
    expect(glossOf('English')).not.toBeVisible();
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to Hebrew translations', hidden: true }),
    ).toBeVisible();
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to English synonyms' }),
    ).toBeVisible();
    expect(within(meaning).getByRole('heading', { name: 'Hints' })).toBeVisible();
    expect(screen.getByTestId('section-literal')).toBeVisible();
    // English (the gloss card): its gloss, the synonyms and lists; no translations, no Literally.
    fireEvent.click(backIn('English'));
    expect(screen.getByRole('heading', { name: /English → English · Gloss/ })).toBeVisible();
    expect(glossOf('English')).toBeVisible();
    expect(glossOf('Hebrew')).not.toBeVisible();
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to Hebrew translations', hidden: true }),
    ).not.toBeVisible();
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to English synonyms' }),
    ).toBeVisible();
    expect(within(meaning).getByRole('heading', { name: 'Hints' })).toBeVisible();
    expect(screen.getByTestId('section-literal')).not.toBeVisible();
    // Typed in the English gloss, then Hebrew chosen: hidden, still unsaved, kept.
    fireEvent.click(glossOf('English'));
    const box = within(meaning).getByRole('textbox', {
      name: 'Edit the English gloss',
    });
    fireEvent.change(box, { target: { value: 'Typed, not saved' } });
    fireEvent.click(backIn('Hebrew'));
    expect(box).not.toBeVisible();
    expect(screen.getByTestId('preview-unsaved')).toHaveTextContent('Includes unsaved changes');
    fireEvent.click(backIn('English'));
    expect(box).toBeVisible();
    expect(box).toHaveValue('Typed, not saved');
  });

  it('⚠ N counts the warnings about the chosen card’s fields; the Warnings list has them all (D-153)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    // "Nothing in any other language" (meanings[0]) is about translation cards.
    const meaning = await screen.findByRole('button', { name: /^Meaning 1/ });
    expect(meaning).toHaveAccessibleName(/1 warning/);
    fireEvent.click(backIn('English'));
    expect(meaning).not.toHaveAccessibleName(/warning/);
    expect(screen.getByText('A synthetic warning')).toBeVisible();
  });

  it('a new meaning with only an English gloss is saved from the English card (D-153)', async () => {
    const posts: unknown[] = [];
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      [`POST /api/admin/terms/${TERM_ID}/meanings`]: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        return Response.json(TERM, { status: 201 });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    const draft = screen.getByTestId('meaning-new');
    const english = within(draft).getByRole('textbox', {
      name: 'Add the English gloss',
      hidden: true,
    });
    expect(english).not.toBeVisible();
    expect(
      within(draft).getByRole('combobox', { name: 'Add to Hebrew translations', hidden: true }),
    ).toBeVisible();
    fireEvent.click(backIn('English'));
    expect(english).toBeVisible();
    expect(
      within(draft).getByRole('combobox', { name: 'Add to Hebrew translations', hidden: true }),
    ).not.toBeVisible();
    const save = within(draft).getAllByRole('button', { name: 'Save meaning' })[0]!;
    expect(save).toBeDisabled();
    expect(within(draft).getAllByText('Add a gloss or a translation first.')[0]).toBeVisible();
    fireEvent.change(english, { target: { value: 'Only an English explanation' } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() =>
      expect(posts).toEqual([
        {
          meaning: {
            glosses: { en: 'Only an English explanation' },
            translations: {},
            hints: [],
            otherSynonyms: [],
          },
        },
      ]),
    );
  });

  it('a new meaning shows its English lists once it is on the Hebrew card, as you type; hidden, they keep their text (D-154)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a meaning' }));
    const draft = screen.getByTestId('meaning-new');
    const hebrew = within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' });
    const hints = within(draft).getByRole('heading', { name: 'Hints', hidden: true });
    expect(hints).not.toBeVisible();
    // The chosen card's row comes first, so what appears comes below the field being typed in.
    expect(hebrew.compareDocumentPosition(hints) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Typed, not added: on the card at once, and its English lists appear.
    fireEvent.change(hebrew, { target: { value: 'מילה-נוספת' } });
    const back = await side('Back');
    expect(await back.findByText(/מילה-נוספת/)).toBeVisible();
    expect(hints).toBeVisible();
    const hint = within(within(draft).getByRole('region', { name: 'Hints' })).getByRole('textbox');
    fireEvent.change(hint, { target: { value: 'A kept hint.' } });
    // Emptied: off the card, the lists hide and keep what was typed.
    fireEvent.change(hebrew, { target: { value: '' } });
    await waitFor(() => expect(hints).not.toBeVisible());
    fireEvent.change(hebrew, { target: { value: 'מילה-נוספת' } });
    expect(hints).toBeVisible();
    expect(hint).toHaveValue('A kept hint.');
  });

  it('a saved meaning not on the chosen card shows only what can put it there; a card not ready hides Literally (D-154)', async () => {
    const englishOnly: AdminTerm = {
      ...TERM,
      meanings: [{ ...TERM.meanings[0]!, terms: [] }],
      warnings: [],
      playableTargets: ['en'],
    };
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(englishOnly),
    });
    const row = await screen.findByRole('button', { name: /^Meaning 1/ });
    expect(backIn('Hebrew')).toHaveAttribute('aria-pressed', 'true');
    expect(row).toHaveTextContent('Not on this card');
    await expandAll();
    const meaning = screen.getByTestId('meaning-1');
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to Hebrew translations' }),
    ).toBeVisible();
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to English synonyms', hidden: true }),
    ).not.toBeVisible();
    expect(within(meaning).getByRole('heading', { name: 'Hints', hidden: true })).not.toBeVisible();
    // No Hebrew card yet: Literally (on a card's back) is hidden too.
    expect(screen.getByTestId('section-literal')).not.toBeVisible();
    // English: the meaning is on the gloss card, with its lists.
    fireEvent.click(backIn('English'));
    expect(
      within(meaning).getByRole('combobox', { name: 'Add to English synonyms' }),
    ).toBeVisible();
    expect(within(meaning).getByRole('heading', { name: 'Hints' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(row).toHaveTextContent('English: “A synthetic gloss” · Hints: 1');
  });

  it('another language’s row has its translations first, then its gloss; the own row keeps its gloss first (D-155)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
    });
    await expandAll();
    const before = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    // A saved meaning, Hebrew chosen.
    const meaning = screen.getByTestId('meaning-1');
    expect(
      before(
        within(meaning).getByRole('combobox', { name: 'Add to Hebrew translations' }),
        within(meaning).getByRole('button', { name: 'Add the Hebrew gloss' }),
      ),
    ).toBe(true);
    // The New meaning box, Hebrew chosen, then English (the gloss card).
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    const draft = screen.getByTestId('meaning-new');
    expect(
      before(
        within(draft).getByRole('combobox', { name: 'Add to Hebrew translations' }),
        within(draft).getByRole('textbox', { name: 'Add the Hebrew gloss' }),
      ),
    ).toBe(true);
    fireEvent.click(backIn('English'));
    expect(
      before(
        within(draft).getByRole('textbox', { name: 'Add the English gloss' }),
        within(draft).getByRole('combobox', { name: 'Add to English synonyms', hidden: true }),
      ),
    ).toBe(true);
  });

  it('an inactive language gets a marked row and a marked preview button (D-027)', async () => {
    const withArabic = {
      languages: [
        ...LANGUAGES.languages,
        {
          code: 'ar',
          name: 'Arabic',
          nativeName: 'العربية',
          dir: 'rtl',
          script: 'Arab',
          isActive: false,
          labels: EMPTY_CARD_LABELS,
          sortOrder: 2,
        },
      ],
      directions: directionsOf(['en', 'he', 'ar']),
    };
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      'GET /api/admin/languages': () => Response.json(withArabic),
    });
    const picker = await screen.findByRole('group', { name: 'Show the back in' });
    fireEvent.click(
      within(picker).getByRole('button', { name: 'Arabic, not shown yet, inactive' }),
    );
    await expandAll();
    expect(
      await screen.findByRole('combobox', { name: 'Add to Arabic translations' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Not shown to learners yet: add a translation or gloss in Arabic to a meaning.',
      ),
    ).toBeVisible();
  });

  it('a card in a direction that is off is marked, with a note under it (D-259)', async () => {
    render(`/admin/terms/${TERM_ID}/old`, {
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(TERM),
      'GET /api/admin/languages': () =>
        Response.json({ ...LANGUAGES, directions: directionsOf(['en', 'he'], ['en:he']) }),
    });
    const picker = await screen.findByRole('group', { name: 'Show the back in' });
    expect(within(picker).getByRole('button', { name: /^Hebrew, .*, off$/ })).toBeVisible();
    expect(within(picker).queryByRole('button', { name: /^English, .*off$/ })).toBeNull();
    expect(
      screen.getByText(
        'English → Hebrew is off: learners won’t see this card until it is switched on in Languages.',
      ),
    ).toBeVisible();
  });

  it('quick add: creates the term with its first meaning', async () => {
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

  it('quick add: the same letters as a term without vowels says to add vowels there first, with a link (D-269)', async () => {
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

  it('quick add: Create takes a translation still in its box, even while Enter is looking it up', async () => {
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

  it('quick add: Create asks "Is it one of these?" for a typed translation that has meanings', async () => {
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
