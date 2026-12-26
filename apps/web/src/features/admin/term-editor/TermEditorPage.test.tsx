import type { AdminTerm, AdminTermSave, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../../test/render';
import { AdminApp } from '../AdminApp';

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };

// Synthetic content only.
const TERM_ID = '11111111-1111-4111-8111-111111111111';
const ONE = '22222222-2222-4222-8222-222222222222';
const TWO = '55555555-5555-4555-8555-555555555555';
const HE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const HE = {
  termId: HE_ID,
  lang: 'he',
  text: 'מילה',
  isCard: false,
  awaitingApproval: false,
  hints: [] as string[],
  otherSynonyms: [] as string[],
};
const TERM: AdminTerm = {
  termId: TERM_ID,
  text: 'sample-term',
  lang: 'en',
  isCard: true,
  awaitingApproval: false,
  inSampleSet: true,
  topicIds: [1],
  topics: [],
  literal: {},
  literalSameAsTranslation: [],
  meanings: [
    {
      meaningId: ONE,
      version: 1,
      glosses: { en: 'A synthetic gloss' },
      terms: [HE],
      hints: ['First hint.', 'Second hint.'],
      otherSynonyms: ['loosely'],
    },
    {
      meaningId: TWO,
      version: 4,
      glosses: { he: 'פירוש' },
      terms: [],
      hints: [],
      otherSynonyms: [],
    },
  ],
  version: 3,
  createdAt: 1,
  updatedAt: 1,
  savedCount: 2,
  warnings: [],
  playableTargets: ['he', 'en'],
};
const language = (code: string, name: string, dir: string, script: string, sortOrder: number) => ({
  code,
  name,
  nativeName: name,
  nameHe: name,
  dir,
  script,
  isActive: true,
  labels: EMPTY_CARD_LABELS,
  sortOrder,
});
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

/** Opens the editor; `saves` collects the bodies sent, answered by `onSave`. */
function open(
  options: {
    term?: AdminTerm;
    onSave?: (body: AdminTermSave) => Response;
    /** Directions turned off in Languages (D-259). */
    off?: string[];
    routes?: Parameters<typeof mockFetch>[0];
    /** The address opened (the term's editor by default). */
    path?: string;
  } = {},
) {
  const term = options.term ?? TERM;
  const saves: AdminTermSave[] = [];
  mockFetch(
    {
      'GET /api/admin/languages': () =>
        Response.json({
          languages: [
            language('en', 'English', 'ltr', 'Latn', 0),
            language('he', 'Hebrew', 'rtl', 'Hebr', 1),
          ],
          directions: directionsOf(['en', 'he'], options.off),
        }),
      'GET /api/admin/topics/names': () =>
        Response.json({
          // The built-in "Other" fills itself with the terms with no topic: never offered (D-298).
          topics: [topic(1, 'Home'), topic(2, 'Nature'), { ...topic(9, 'Other'), builtin: true }],
        }),
      'GET /api/admin/terms': () =>
        Response.json({ terms: [], nextCursor: null, total: 0, pageSize: 50 }),
      'GET /api/admin/terms/lookup': () => Response.json({ term: null }),
      [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(term),
      [`PUT /api/admin/terms/${TERM_ID}`]: (init) => {
        const body = JSON.parse(String(init?.body)) as AdminTermSave;
        saves.push(body);
        return options.onSave?.(body) ?? Response.json({ ...term, version: term.version + 1 });
      },
      ...options.routes,
    },
    ADMIN,
  );
  const { router } = renderRoutes(
    [{ path: '/admin/*', element: <AdminApp /> }],
    [options.path ?? `/admin/terms/${TERM_ID}`],
  );
  return { saves, router };
}

const meaning = (n: number) => within(screen.getByTestId(`meaning-${n}`));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const save = () => screen.getByRole('button', { name: 'Save' });
const unsaved = () => screen.getByTestId('unsaved-count').textContent;
const loaded = () => screen.findByRole('textbox', { name: 'Text (front of the card)' });
/** One side of the card, drawn in its phone frame. */
const side = async (name: 'front' | 'back') => {
  const title = name === 'front' ? 'Front' : 'Back';
  const body = await waitFor(() => {
    const frame = screen.getByTitle<HTMLIFrameElement>(title);
    expect(frame.contentDocument?.querySelector('.flip-card')).not.toBeNull();
    return frame.contentDocument!.body;
  });
  return body;
};
const part = (body: HTMLElement, name: string) =>
  body.querySelector<HTMLElement>(`[data-card-part="${name}"]`)!;

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('the term editor (D-242)', () => {
  it('everything is open; Save and Discard are off until something changes', async () => {
    open();
    expect(await loaded()).toHaveValue('sample-term');
    expect(screen.getByRole('heading', { level: 1, name: 'sample-term' })).toBeInTheDocument();
    expect(meaning(1).getByRole('textbox', { name: 'Hints 1' })).toHaveValue('First hint.');
    expect(meaning(1).getByRole('link', { name: 'Open “מילה”' })).toHaveAttribute(
      'href',
      `/admin/terms/${HE_ID}`,
    );
    expect(meaning(2).getByRole('textbox', { name: 'Hebrew gloss' })).toHaveValue('פירוש');
    // The meanings around it, side by side (D-288).
    expect(meaning(1).getByRole('link', { name: 'Resolve…' })).toHaveAttribute(
      'href',
      `/admin/meanings/around/${TERM_ID}`,
    );
    expect(screen.getByRole('switch', { name: 'Card' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Sample set' })).toBeChecked();
    expect(save()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDisabled();
    expect(unsaved()).toBe('');
  });

  it("each meaning shows the term's own part once, on top, whatever language is chosen; the chosen language under it (D-293)", async () => {
    open();
    await loaded();
    const parts = () =>
      meaning(1)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent);
    expect(parts()).toEqual(['English · this term', 'Hebrew']);
    // The English gloss is in the top part: edited without switching to its card.
    expect(meaning(1).getByRole('textbox', { name: 'English gloss' })).toHaveValue(
      'A synthetic gloss',
    );
    expect(meaning(1).getByRole('combobox', { name: 'Add to Hebrew translations' })).toBeVisible();
    // The gloss card: no lower part (its only field, the English gloss, is on top); the top part is
    // the same fields.
    const hint = meaning(1).getByRole('textbox', { name: 'Hints 1' });
    fireEvent.click(screen.getByRole('button', { name: 'English gloss card, ready' }));
    expect(parts()).toEqual(['English · this term']);
    expect(meaning(1).queryByRole('textbox', { name: 'Hebrew gloss' })).toBeNull();
    expect(meaning(1).getByRole('textbox', { name: 'Hints 1' })).toBe(hint);
    expect(meaning(1).getByRole('textbox', { name: 'English gloss' })).toHaveValue(
      'A synthetic gloss',
    );
  });

  it('the language switch: "Translations into" each other language, then the gloss card, each marked (D-293)', async () => {
    open();
    await loaded();
    const group = screen.getByRole('group', { name: 'Translations into' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Hebrew, ready', 'English gloss card, ready']);
    expect(within(group).getByRole('button', { name: 'Hebrew, ready' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('a meaning not on the chosen card says what it is, from another card; the line stays while in the tab', async () => {
    open();
    await loaded();
    // Both meanings are on the Hebrew card: nothing to say.
    expect(screen.queryAllByTestId('meaning-about')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'English gloss card, ready' }));
    expect(meaning(1).queryByTestId('meaning-about')).toBeNull();
    expect(meaning(2).getByTestId('meaning-about')).toHaveTextContent('Hebrew card: פירוש');
    // Once it has an English gloss it is on this card, but the line stays so nothing moves...
    type(meaning(2).getByRole('textbox', { name: 'English gloss' }), 'A gloss');
    expect(meaning(2).getByTestId('meaning-about')).toHaveTextContent('Hebrew card: פירוש');
    // ...until the card is chosen again: then the fields speak for themselves.
    fireEvent.click(screen.getByRole('button', { name: /^Hebrew,/ }));
    fireEvent.click(screen.getByRole('button', { name: /^English gloss card/ }));
    expect(meaning(2).queryByTestId('meaning-about')).toBeNull();
  });

  it("a meaning not on the chosen card still shows the term's own part, and the line has no hint", async () => {
    open({
      term: {
        ...TERM,
        meanings: [TERM.meanings[0]!, { ...TERM.meanings[1]!, hints: ['A **bold** hint.'] }],
      },
    });
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'English gloss card, ready' }));
    expect(
      meaning(2)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['English · this term']);
    expect(meaning(2).getByRole('textbox', { name: 'Hints 1' })).toHaveValue('A **bold** hint.');
    expect(meaning(2).getByTestId('meaning-about')).toHaveTextContent(/^Hebrew card: פירוש$/);
  });

  it('one Save sends every change together, with text typed but not added; then nothing is unsaved', async () => {
    const saved: AdminTerm = {
      ...TERM,
      version: 4,
      text: 'renamed-term',
      isCard: false,
      topicIds: [1, 2],
      meanings: [
        {
          ...TERM.meanings[0]!,
          version: 2,
          glosses: {},
          hints: ['Edited hint.', 'Second hint.', 'Third hint.'],
        },
        { ...TERM.meanings[1]!, otherSynonyms: ['close'] },
      ],
    };
    const { saves } = open({ onSave: () => Response.json(saved) });
    type(await loaded(), 'renamed-term');
    fireEvent.click(screen.getByRole('switch', { name: 'Card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add a topic' }));
    expect(screen.queryByRole('checkbox', { name: 'Other' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Nature' }));
    type(meaning(1).getByRole('textbox', { name: 'Hints 1' }), 'Edited hint.');
    type(meaning(1).getByRole('textbox', { name: 'Add: Hints' }), 'Third hint.');
    type(meaning(2).getByRole('textbox', { name: 'Add: Other synonyms' }), 'close');
    // The English gloss, in the top part: no need to switch to its card (D-293).
    type(meaning(1).getByRole('textbox', { name: 'English gloss' }), '');
    expect(unsaved()).toBe('6 unsaved changes');
    expect(saves).toEqual([]);
    fireEvent.click(save());
    await waitFor(() => expect(unsaved()).toBe(''));
    expect(saves).toEqual([
      {
        version: 3,
        text: 'renamed-term',
        isCard: false,
        topicIds: [1, 2],
        meanings: [
          {
            meaningId: ONE,
            version: 1,
            glosses: { en: null },
            hints: ['Edited hint.', 'Second hint.', 'Third hint.'],
          },
          { meaningId: TWO, version: 4, otherSynonyms: ['close'] },
        ],
        removeMeanings: [],
      },
    ]);
    expect(await screen.findByText('Changes saved')).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'renamed-term' })).toBeInTheDocument();
  });

  it('a card in a direction that is off is marked in the language switch and under the card (D-259)', async () => {
    open({ off: ['en:en'] });
    await loaded();
    expect(screen.getByRole('button', { name: 'Hebrew, ready' })).toBeVisible();
    expect(screen.queryByText(/ is off: learners/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'English gloss card (off), ready' }));
    expect(
      screen.getByText(
        'English → English is off: learners won’t see this card until it is switched on in Languages.',
      ),
    ).toBeVisible();
  });

  it('the same translation on two meanings and a gloss missing: said under the card (D-291)', async () => {
    const [first, second] = TERM.meanings;
    open({
      term: {
        ...TERM,
        meanings: [
          { ...first!, glosses: { en: 'A synthetic gloss' } },
          { ...second!, terms: [HE], glosses: { he: 'פירוש' } },
        ],
      },
    });
    await loaded();
    const note =
      'Meaning 1 shows the same translation as meaning 2: add a Hebrew gloss so learners can tell them apart.';
    expect(screen.getByText(note)).toBeVisible();
    // Only the one without a gloss is named.
    expect(screen.queryByText(/^Meaning 2 shows the same translation/)).toBeNull();
    type(meaning(1).getByRole('textbox', { name: 'Hebrew gloss' }), 'פירוש אחר');
    await waitFor(() => expect(screen.queryByText(note)).toBeNull());
  });

  it('Ctrl+S saves from a field; Discard brings back what is saved', async () => {
    const { saves } = open();
    const field = await loaded();
    type(field, 'typed');
    expect(unsaved()).toBe('1 unsaved change');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(field).toHaveValue('sample-term');
    expect(fireEvent.keyDown(field, { key: 's', ctrlKey: true })).toBe(false); // not the browser's
    expect(saves).toEqual([]);
    type(field, 'typed');
    fireEvent.keyDown(field, { key: 's', ctrlKey: true });
    await waitFor(() => expect(saves).toHaveLength(1));
  });

  it('a translation is added with Enter, as the term the server knows; nothing is stored yet', async () => {
    const { saves } = open({
      routes: {
        'GET /api/admin/terms/lookup': () =>
          Response.json({ term: { ...HE, termId: OTHER, text: 'נוספת', meanings: [] } }),
      },
    });
    await loaded();
    const box = meaning(1).getByRole('combobox', { name: 'Add to Hebrew translations' });
    type(box, 'נוספת');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await meaning(1).findByRole('link', { name: 'Open “נוספת”' })).toBeVisible();
    expect(box).toHaveValue('');
    fireEvent.click(meaning(1).getByRole('button', { name: 'Take “מילה” off this meaning' }));
    expect(unsaved()).toBe('1 unsaved change');
    fireEvent.click(save());
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.meanings[0]).toEqual({
      meaningId: ONE,
      version: 1,
      addTerms: [{ lang: 'he', text: 'נוספת' }],
      removeTerms: [HE_ID],
    });
  });

  it('× on a term with hints in the meaning asks first and lists them; Keep keeps it (D-287)', async () => {
    const withHints = { ...HE, hints: ['רמז לדוגמה.'], otherSynonyms: ['קרובה'] };
    open({ term: { ...TERM, meanings: [{ ...TERM.meanings[0]!, terms: [withHints] }] } });
    await loaded();
    const off = () =>
      fireEvent.click(meaning(1).getByRole('button', { name: 'Take “מילה” off this meaning' }));
    off();
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Take “מילה” off this meaning?')).toBeVisible();
    const loses = within(dialog).getByTestId('loses');
    expect(within(loses).getByText('רמז לדוגמה.')).toBeVisible();
    expect(within(loses).getByText('קרובה')).toBeVisible();
    // In the removed term's language, not the term's own.
    expect(within(loses).getByText('רמז לדוגמה.').closest('ul')).toHaveAttribute('dir', 'rtl');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep' }));
    expect(meaning(1).getByRole('link', { name: 'Open “מילה”' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();

    off();
    dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take off' }));
    expect(meaning(1).queryByRole('link', { name: 'Open “מילה”' })).toBeNull();
    expect(unsaved()).toBe('1 unsaved change');
  });

  it("removing a meaning lists the term's own hints and other synonyms in it (D-287)", async () => {
    open();
    await loaded();
    fireEvent.click(meaning(1).getByRole('button', { name: 'Remove meaning 1 from this term' }));
    const loses = within(screen.getByRole('dialog')).getByTestId('loses');
    expect(within(loses).getByText('Deleted with it:')).toBeVisible();
    expect(within(loses).getByText('Second hint.')).toBeVisible();
    expect(within(loses).getByText('loosely')).toBeVisible();
  });

  it('meanings move with ↑ ↓ (only with two or more), go after a question, and a blank one at once', async () => {
    const { saves } = open();
    await loaded();
    expect(meaning(1).getByRole('button', { name: 'Move meaning 1 up' })).toBeDisabled();
    fireEvent.click(meaning(2).getByRole('button', { name: 'Move meaning 2 up' }));
    expect(meaning(1).getByRole('textbox', { name: 'Hebrew gloss' })).toHaveValue('פירוש');
    // The keyboard stays on the meaning that moved.
    expect(meaning(1).getByRole('button', { name: 'Move meaning 1 down' })).toHaveFocus();
    expect(unsaved()).toBe('1 unsaved change');

    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    expect(meaning(3).getByRole('combobox', { name: 'Add to Hebrew translations' })).toHaveFocus();
    expect(unsaved()).toBe('1 unsaved change'); // an empty one isn't a change
    fireEvent.click(meaning(3).getByRole('button', { name: 'Remove meaning 3 from this term' }));
    expect(screen.queryByTestId('meaning-3')).toBeNull();

    fireEvent.click(meaning(1).getByRole('button', { name: 'Remove meaning 1 from this term' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Remove meaning 1 from this term?')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove from this term' }));
    expect(meaning(1).queryByRole('button', { name: /^Move meaning/ })).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toEqual({
      version: 3,
      meanings: [{ meaningId: ONE, version: 1 }],
      removeMeanings: [TWO],
    });
  });

  it('a new meaning shows its hints at once; the card follows every key', async () => {
    const { saves } = open();
    await loaded();
    const back = await side('back');
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    expect(meaning(3).getByRole('textbox', { name: 'Add: Hints' })).toBeVisible();
    expect(
      screen.getByText('Meaning 3 isn’t on this card yet: add a translation or gloss in Hebrew.'),
    ).toBeVisible();
    type(meaning(3).getByRole('combobox', { name: 'Add to Hebrew translations' }), 'חדשה');
    expect(part(back, '2.terms')).toHaveTextContent('חדשה');
    expect(screen.queryByText(/isn’t on this card yet/)).toBeNull();
    type(meaning(3).getByRole('textbox', { name: 'Add: Hints' }), 'New hint.');
    expect(part(back, '2.hints')).toHaveTextContent('New hint.');
    fireEvent.click(save());
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.meanings[2]).toEqual({
      new: { glosses: {}, translations: { he: ['חדשה'] }, hints: ['New hint.'], otherSynonyms: [] },
    });
  });

  it('the card and the fields point at each other', async () => {
    open();
    const text = await loaded();
    const [front, back] = [await side('front'), await side('back')];
    act(() => text.focus());
    expect(part(front, 'text')).toHaveAttribute('data-lit');
    act(() => meaning(1).getByRole('textbox', { name: 'Hints 2' }).focus());
    expect(part(front, 'text')).not.toHaveAttribute('data-lit');
    expect(part(front, '0.hints')).toHaveAttribute('data-lit');
    fireEvent.click(part(back, '1.gloss'));
    expect(meaning(2).getByRole('textbox', { name: 'Hebrew gloss' })).toHaveFocus();
    expect(part(back, '1.gloss')).toHaveAttribute('data-lit');
    // The English gloss is on the English gloss card only: nothing on this card is outlined for it.
    act(() => meaning(1).getByRole('textbox', { name: 'English gloss' }).focus());
    expect(back.querySelector('[data-lit]')).toBeNull();
    fireEvent.click(part(back, '0.terms'));
    expect(meaning(1).getByRole('combobox', { name: 'Add to Hebrew translations' })).toHaveFocus();
    // Only other synonyms on the line: it goes to them.
    fireEvent.click(part(back, '0.synonyms'));
    expect(meaning(1).getByRole('textbox', { name: 'Add: Other synonyms' })).toHaveFocus();
    expect(part(back, '0.synonyms')).toHaveAttribute('data-lit');
    // On the gloss card, its gloss goes to the English gloss in the top part, and back.
    fireEvent.click(screen.getByRole('button', { name: 'English gloss card, ready' }));
    const glossBack = await side('back');
    fireEvent.click(part(glossBack, '0.gloss'));
    expect(meaning(1).getByRole('textbox', { name: 'English gloss' })).toHaveFocus();
    expect(part(glossBack, '0.gloss')).toHaveAttribute('data-lit');
  });

  it('the ✕ empties a field as one unsaved change; Discard brings the text back (D-268)', async () => {
    open();
    const field = await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Text (front of the card)' }));
    expect(field).toHaveValue('');
    expect(field).toHaveFocus();
    expect(unsaved()).toBe('1 unsaved change');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(field).toHaveValue('sample-term');
    // A hint already added has its own × that removes it, so no ✕ of its own; the next one has.
    const add = meaning(1).getByRole('textbox', { name: 'Add: Hints' });
    type(add, 'Typed hint.');
    fireEvent.click(meaning(1).getByRole('button', { name: 'Clear Add: Hints' }));
    expect(add).toHaveValue('');
    expect(meaning(1).queryByRole('button', { name: /^Clear Hints/ })).toBeNull();
  });

  it('hints: Enter adds, ↑ ↓ on the handle moves, × removes', async () => {
    open();
    await loaded();
    const hints = () =>
      meaning(1)
        .getAllByRole('textbox', { name: /^Hints \d/ })
        .map((el) => (el as HTMLTextAreaElement).value);
    const add = meaning(1).getByRole('textbox', { name: 'Add: Hints' });
    type(add, 'Third hint.');
    fireEvent.keyDown(add, { key: 'Enter' });
    expect(hints()).toEqual(['First hint.', 'Second hint.', 'Third hint.']);
    expect(add).toHaveValue('');
    const handle = () =>
      meaning(1).getByRole('button', { name: 'Move “Third hint.”: drag it, or press ↑ or ↓' });
    fireEvent.keyDown(handle(), { key: 'ArrowUp' });
    expect(hints()).toEqual(['First hint.', 'Third hint.', 'Second hint.']);
    expect(handle()).toHaveFocus();
    fireEvent.click(meaning(1).getByRole('button', { name: 'Remove “First hint.”' }));
    expect(hints()).toEqual(['Third hint.', 'Second hint.']);
  });

  it('the guard: a term with meanings typed into a new one asks; joining it is sent on Save', async () => {
    const { saves } = open({
      routes: {
        'GET /api/admin/terms/lookup': () =>
          Response.json({
            term: {
              ...HE,
              termId: OTHER,
              text: 'נמצאה',
              meanings: [{ meaningId: OTHER, glosses: { en: 'The fruit', he: 'הפרי' }, terms: [] }],
            },
          }),
      },
    });
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    // Typed, not added: Save asks the same question, and saves nothing yet.
    type(meaning(3).getByRole('combobox', { name: 'Add to Hebrew translations' }), 'נמצאה');
    fireEvent.click(save());
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('1. The fruit')).toBeVisible();
    expect(saves).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this meaning' }));
    expect(meaning(3).getByText(/joins this meaning when you save/)).toBeVisible();
    expect(meaning(3).getByRole('link', { name: 'Open “נמצאה”' })).toBeVisible();
    expect(meaning(3).getByText('הפרי')).toBeVisible();
    expect(meaning(3).queryByRole('combobox')).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.meanings[2]).toEqual({ join: OTHER });
  });

  it('"Same as the translation" needs exactly one translation; it replaces the entries', async () => {
    const { saves } = open({ term: { ...TERM, literal: { he: ['מילולי'] } } });
    await loaded();
    const literal = within(screen.getByRole('region', { name: 'Literally' }));
    expect(literal.getByRole('textbox', { name: 'Literally 1' })).toHaveValue('מילולי');
    fireEvent.click(literal.getByRole('checkbox', { name: 'Same as the translation' }));
    expect(literal.queryByRole('textbox')).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).toMatchObject({ literal: {}, literalSameAsTranslation: ['he'] });
  });

  it('changed elsewhere: it says so, keeps what was typed, and can load the saved version', async () => {
    let stored = TERM;
    open({
      onSave: () =>
        Response.json(
          { error: { code: 'CONFLICT', message: 'Stale', details: { reason: 'stale' } } },
          { status: 409 },
        ),
      routes: { [`GET /api/admin/terms/${TERM_ID}`]: () => Response.json(stored) },
    });
    const field = await loaded();
    type(field, 'typed-here');
    stored = { ...TERM, version: 9, text: 'changed-there' };
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('What you typed is still here');
    expect(field).toHaveValue('typed-here');
    fireEvent.click(within(alert).getByRole('button', { name: 'Load the saved version' }));
    await waitFor(() => expect(field).toHaveValue('changed-there'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(unsaved()).toBe('');
  });

  it('the same letters as terms with vowels: Save says so and links each of them (D-269)', async () => {
    const message = 'Same letters as “קֶלֶמ”, which has vowels: write this one with vowels too';
    open({
      onSave: () =>
        Response.json(
          {
            error: {
              code: 'CONFLICT',
              message,
              details: {
                reason: 'same-letters',
                need: 'vowels-here',
                terms: [{ termId: OTHER, text: 'קֶלֶמ' }],
              },
            },
          },
          { status: 409 },
        ),
    });
    type(await loaded(), 'typed');
    fireEvent.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(within(alert).getByRole('link', { name: 'Open “קֶלֶמ”' })).toHaveAttribute(
      'href',
      `/admin/terms/${OTHER}`,
    );
    expect(unsaved()).toBe('1 unsaved change');
  });

  it('a refused save says where the problem is, counting the meanings as on the page', async () => {
    open({
      onSave: () =>
        Response.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Bold marks come in pairs',
              details: [{ path: 'meanings[0].hints[0]', message: 'Bold marks come in pairs' }],
            },
          },
          { status: 400 },
        ),
    });
    await loaded();
    // An empty meaning is first on the page, and isn't sent.
    fireEvent.click(screen.getByRole('button', { name: '+ Add a meaning' }));
    fireEvent.click(meaning(3).getByRole('button', { name: 'Move meaning 3 up' }));
    fireEvent.click(meaning(2).getByRole('button', { name: 'Move meaning 2 up' }));
    type(meaning(2).getByRole('textbox', { name: 'Hints 1' }), '**open');
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Meaning 2, Hints: Bold marks come in pairs',
    );
    // Typing again takes the message away.
    type(meaning(2).getByRole('textbox', { name: 'Hints 1' }), 'closed');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaving with unsaved changes asks: Stay keeps them, Leave goes', async () => {
    const { router } = open();
    type(await loaded(), 'typed');
    fireEvent.click(screen.getByRole('link', { name: '← All terms' }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Leave without saving?')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(await loaded()).toHaveValue('typed');
    fireEvent.click(screen.getByRole('link', { name: '← All terms' }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/terms'));
  });

  it('the term and each saved meaning show their ids, each with ⧉', async () => {
    open();
    await loaded();
    expect(screen.getByRole('button', { name: `Copy id ${TERM_ID}` })).toBeInTheDocument();
    expect(meaning(1).getByRole('button', { name: `Copy id ${ONE}` })).toBeInTheDocument();
    expect(meaning(2).getByRole('button', { name: `Copy id ${TWO}` })).toBeInTheDocument();
  });

  it('⋯ has the version, who saved it and Move to Trash; Escape closes it', async () => {
    open();
    await loaded();
    const more = screen.getByRole('button', { name: 'More actions' });
    fireEvent.click(more);
    expect(screen.getByText(/Version 3/)).toHaveTextContent('Saved by 2 learners');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Move to Trash' })).toBeNull();
    expect(more).toHaveFocus();
    fireEvent.click(more);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));
    expect(
      within(screen.getByRole('dialog')).getByText('Move “sample-term” to Trash?'),
    ).toBeVisible();
  });

  it('awaiting approval: Approve waits until nothing is unsaved', async () => {
    const approved = vi.fn(() => Response.json({ ...TERM, version: 4 }));
    open({
      term: { ...TERM, awaitingApproval: true },
      routes: { [`POST /api/admin/terms/${TERM_ID}/approve`]: approved },
    });
    const field = await loaded();
    type(field, 'typed');
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
    expect(approved).toHaveBeenCalledOnce();
    // Green, right after the topics' +, not a toast over Save and ⋯; gone with the next edit.
    const note = screen.getByTestId('approved');
    expect(note).toHaveTextContent('✓ Approved');
    expect(note).toHaveClass('text-know');
    expect(screen.getByRole('group', { name: 'Topics' }).nextElementSibling).toBe(note);
    type(field, 'typed again');
    expect(note).toBeEmptyDOMElement();
  });
});

describe('cards to fix in the editor (D-281)', () => {
  it('?view= opens that card, and a flagged card shows its note with Fixed', async () => {
    const deletes: string[] = [];
    open({
      path: `/admin/terms/${TERM_ID}?view=ar`,
      routes: {
        'GET /api/admin/languages': () =>
          Response.json({
            languages: [
              language('en', 'English', 'ltr', 'Latn', 0),
              language('he', 'Hebrew', 'rtl', 'Hebr', 1),
              language('ar', 'Arabic', 'rtl', 'Arab', 2),
            ],
            directions: directionsOf(['en', 'he', 'ar']),
          }),
        'GET /api/admin/card-flags': () =>
          Response.json({
            cardFlags: deletes.length
              ? []
              : [
                  {
                    termId: TERM_ID,
                    lang: 'en',
                    dir: 'ltr',
                    text: 'sample-term',
                    langTarget: 'he',
                    note: 'the second hint is unclear',
                    createdAt: 1,
                  },
                ],
          }),
        [`DELETE /api/admin/card-flags/${TERM_ID}/he`]: () => {
          deletes.push('he');
          return Response.json({ ok: true });
        },
      },
    });
    await loaded();
    expect(screen.getByRole('button', { name: /^Arabic/ })).toHaveAttribute('aria-pressed', 'true');
    const note = await screen.findByTestId('flag-note');
    expect(note).toHaveTextContent('Flagged to fix: EN → HE · the second hint is unclear');
    fireEvent.click(within(note).getByRole('button', { name: 'Fixed' }));
    await waitFor(() => expect(screen.queryByTestId('flag-note')).toBeNull());
    expect(deletes).toEqual(['he']);
  });
});
