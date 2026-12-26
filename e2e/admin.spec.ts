import { expect, test, type Locator, type Page } from './fixtures';
import { swipe } from './touch';

// Admin journey (PRD §17 E2E) with the test-only session (the Access check is skipped in test).
// Synthetic content only.

const nav = (page: Page, name: string): Locator =>
  page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name, exact: true }).first();

async function openNav(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Admin menu' });
  if (await menu.isVisible()) await menu.click();
  await nav(page, name).click();
}

// These run in the projects desktop-admin and mobile-admin (playwright.config.ts), alone.
const isMobile = (testInfo: { project: { use: { isMobile?: boolean } } }) =>
  !!testInfo.project.use.isMobile;

async function count(page: Page, langSource: string, langTarget: string, topic?: number) {
  const res = await page.request.get(
    `/api/practices/counts?langSource=${langSource}&langTarget=${langTarget}`,
  );
  const body = (await res.json()) as { all: number; topics: Record<string, number> };
  return topic === undefined ? body.all : (body.topics[String(topic)] ?? 0);
}

test('admin creates a term with a translation, edits it, previews it, bulk-topics it, trashes and restores it', async ({
  page,
  baseURL,
}, testInfo) => {
  const res = await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect(res.status()).toBe(200);
  const stamp = `${testInfo.project.name}-${Date.now()}`;
  const text = `e2e-term-${stamp}`;
  const translation = `מילה-${stamp}`;
  const heEn = await count(page, 'he', 'en');

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  // "+ New term" is on the Terms page only (D-156).
  await expect(page.getByRole('link', { name: '+ New term' })).toHaveCount(0);
  await openNav(page, 'Terms');
  await page.getByRole('link', { name: '+ New term' }).click();

  // New term (PRD §7): the term and its first meaning on one screen.
  await expect(page.getByLabel('Language')).toHaveValue('en');
  await page.getByLabel('Text (front of the card)', { exact: true }).fill(text);
  const box = page.getByRole('combobox', { name: 'Add to Hebrew translations' });
  await box.fill(translation);
  await box.press('Enter');
  await expect(page.getByText(translation)).toBeVisible();
  await page.getByRole('button', { name: 'Create and open the editor' }).click();
  await expect(page).toHaveURL(/\/admin\/terms\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel('Text (front of the card)', { exact: true })).toHaveValue(text);

  // The editor (D-242): everything is open, and the cards show each key as it is typed. Both sides at
  // once, each in a phone-sized frame; EN → HE (translation), then EN → EN (gloss).
  const meaning = page.getByTestId('meaning-1');
  const front = page.frameLocator('iframe[title="Front"]');
  const back = page.frameLocator('iframe[title="Back"]');
  const unsaved = page.getByTestId('unsaved-count');
  await expect(front.getByTestId('front-text')).toHaveText(text);
  await expect(back.locator('.flip-card__back').getByText(translation)).toBeVisible();
  const hint = meaning.getByRole('textbox', { name: 'Add: Hints' });
  await hint.fill('A **synthetic** hint.');
  // The hint's **synthetic** is bold on the card, without the marks (D-143).
  await expect(front.locator('.flip-card__front strong', { hasText: 'synthetic' })).toBeVisible();
  await expect(front.locator('.flip-card__front')).toContainText('A synthetic hint.');
  await hint.press('Enter');
  await expect(meaning.getByRole('textbox', { name: 'Hints 1' })).toHaveValue(
    'A **synthetic** hint.',
  );
  // A click on the card goes to the field behind it.
  await back.locator('[data-card-part="0.terms"]').click();
  await expect(meaning.getByRole('combobox', { name: 'Add to Hebrew translations' })).toBeFocused();
  // The English gloss is in the meaning's top part, the term's own: typed without leaving Hebrew; it
  // is on the English gloss card (D-293).
  await meaning.getByRole('textbox', { name: 'English gloss' }).fill('A synthetic gloss');
  await expect(page.getByRole('button', { name: 'English gloss card, ready' })).toBeVisible();
  // Switching languages changes only the part under it: the top part stays where it is on the page
  // (measured from the page's top: a shorter page may scroll less).
  const hintsField = meaning.getByRole('textbox', { name: 'Hints 1' });
  const pageTop = () =>
    hintsField.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const before = await pageTop();
  await page.getByRole('button', { name: 'English gloss card, ready' }).click();
  await expect(back.locator('.flip-card__back').getByText('A synthetic gloss')).toBeVisible();
  expect(await pageTop()).toBeCloseTo(before, 0);
  await expect(meaning.getByRole('textbox', { name: 'Hebrew gloss' })).toHaveCount(0);
  // One Save for all of it.
  await expect(unsaved).toHaveText('2 unsaved changes');
  await page.keyboard.press('Control+s');
  await expect(page.getByText('Changes saved')).toBeVisible();
  await page.reload();
  await expect(meaning.getByRole('textbox', { name: 'Hints 1' })).toHaveValue(
    'A **synthetic** hint.',
  );
  await expect(unsaved).toHaveText('');

  // The translation is a term of its own, created with Card: No; switched on, it plays HE → EN.
  expect(await count(page, 'he', 'en')).toBe(heEn);
  await meaning.getByRole('link', { name: `Open “${translation}”` }).click();
  await expect(page.getByRole('heading', { name: translation, level: 1 })).toBeAttached();
  await page.getByRole('switch', { name: 'Card' }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Changes saved')).toBeVisible();
  await expect.poll(() => count(page, 'he', 'en')).toBe(heEn + 1);
  // One click back to the term it was opened from.
  await page.getByRole('button', { name: `Back to “${text}”` }).click();
  await expect(page.getByRole('heading', { name: text, level: 1 })).toBeAttached();

  // Bulk topics: tick the term in the list, add it to Home; the topic's count follows.
  const topics = (await (await page.request.get('/api/admin/topics')).json()) as {
    topics: { id: number; slug: string }[];
  };
  const home = topics.topics.find((t) => t.slug === 'home')!.id;
  const inHome = await count(page, 'en', 'he', home);
  await openNav(page, 'Terms');
  await page.getByLabel('Search', { exact: true }).fill(text);
  // The search has run: one term listed (a new search clears the ticks, as it should).
  await expect(page.getByText('1 term', { exact: true })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: text });
  await row.getByRole('checkbox').check();
  await expect(page.getByText('1 selected')).toBeVisible();
  await page.getByRole('combobox', { name: 'Topic' }).last().selectOption(String(home));
  await page.getByRole('button', { name: 'Add to topic' }).click();
  await expect(page.getByText('1 changed, 0 already so')).toBeVisible();
  await expect.poll(() => count(page, 'en', 'he', home)).toBe(inHome + 1);

  // Move to Trash, then restore it.
  await row.getByRole('link', { name: text, exact: true }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Move to Trash' }).click();
  await page
    .getByRole('dialog', { name: `Move “${text}” to Trash?` })
    .getByRole('button', { name: 'Move to Trash' })
    .click();
  await expect(page).toHaveURL(/\/admin\/terms$/);
  await openNav(page, 'Trash');
  const trashed = page.getByRole('listitem').filter({ hasText: text });
  await trashed.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Term restored')).toBeVisible();
});

test('quick terms: "+" on Home adds one and closes, twice; one is made into a term with its spelling fixed (D-274)', async ({
  page,
  baseURL,
}, testInfo) => {
  const res = await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect(res.status()).toBe(200);
  const stamp = `${testInfo.project.name}-${Date.now()}`;
  const typo = `e2e-quikc-${stamp}`;
  const fixed = `e2e-quick-${stamp}`;
  const other = `e2e-other-${stamp}`;

  // Home: the admins' "+" key opens the panel, the term field ready.
  await page.goto('/');
  // On screen as Home opens, without scrolling; it floats, so it stays there as the page scrolls.
  const key = page.getByRole('button', { name: 'Add a quick term' });
  await expect(key).toBeInViewport();
  await key.click();
  const panel = page.getByRole('dialog', { name: 'Quick terms' });
  const term = panel.getByLabel('Term', { exact: true });
  await expect(term).toBeFocused();
  // Every field's text is at least 16px: an iPhone zooms the page in on a smaller one.
  for (const field of await panel.locator('input:not([aria-hidden])').all()) {
    expect(
      await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBeGreaterThanOrEqual(16);
  }
  await panel.getByRole('radio', { name: 'English' }).click();
  await term.fill(typo);
  await panel.getByLabel('Note (optional)').fill('heard it today');
  // ➤ adds it and closes the panel; Home says it was saved.
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText(new RegExp(`^“${typo}” saved · \\d+ waiting$`))).toBeVisible();
  // Again for a second one, with Enter.
  await key.click();
  await panel.getByLabel('Term', { exact: true }).fill(other);
  await panel.getByLabel('Term', { exact: true }).press('Enter');
  await expect(panel).toHaveCount(0);
  await key.click();
  await panel.getByRole('link', { name: 'See all →' }).click();

  // The admin page: both waiting; "Make a term" opens New term filled in.
  await expect(page).toHaveURL(/\/admin\/quick-terms$/);
  // A row by its term, which is a field (D-277): its text isn't the row's text.
  const rowOf = (text: string) =>
    page
      .getByRole('listitem')
      .filter({ has: page.getByRole('textbox', { name: `Term “${text}”`, exact: true }) });
  const entry = rowOf(typo);
  await expect(entry.getByRole('textbox', { name: `Note on “${typo}”` })).toHaveValue(
    'heard it today',
  );
  await expect(rowOf(other)).toBeVisible();
  // The other's note is added in place (D-277): Enter saves it. Its fields are 16px too.
  const otherNote = page.getByRole('textbox', { name: `Note on “${other}”` });
  for (const field of [otherNote, page.getByRole('textbox', { name: `Term “${other}”` })]) {
    expect(
      await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
    ).toBeGreaterThanOrEqual(16);
  }
  await otherNote.fill('added later');
  await otherNote.press('Enter');
  await expect(page.getByTestId('sticky-row').getByRole('status')).toHaveText('✓Saved');
  const saved = (await (await page.request.get('/api/admin/quick-terms')).json()) as {
    quickTerms: { text: string; note: string | null }[];
  };
  expect(saved.quickTerms.find((q) => q.text === other)?.note).toBe('added later');
  await entry.getByRole('link', { name: 'Make a term' }).click();
  await expect(page.getByText('From a quick term')).toBeVisible();
  const text = page.getByLabel('Text (front of the card)', { exact: true });
  await expect(text).toHaveValue(typo);
  await expect(page.getByLabel('Language')).toHaveValue('en');
  await text.fill(fixed);
  await page.getByRole('button', { name: 'Create', exact: true }).click();

  // Back on Quick terms: the entry is gone, the other still waits, and the term exists.
  await expect(page).toHaveURL(/\/admin\/quick-terms$/);
  await expect(rowOf(other)).toBeVisible();
  await expect(rowOf(typo)).toHaveCount(0);
  const lookup = await page.request.get(`/api/admin/terms/lookup?lang=en&text=${fixed}`);
  expect(((await lookup.json()) as { term: unknown }).term).not.toBeNull();

  // The other is removed: a swipe left on a phone, ✕ on a computer. It goes at once, with Undo
  // beside the count, which brings it back; the server is told only when Undo is over.
  const otherRow = rowOf(other);
  const removeOther = async () => {
    if (isMobile(testInfo)) await swipe(page, -250, otherRow);
    else await otherRow.getByRole('button', { name: `Remove “${other}”` }).click();
    await expect(otherRow).toHaveCount(0);
  };
  const deletes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'DELETE' && r.url().includes('/api/admin/quick-terms/'))
      deletes.push(r.url());
  });
  await removeOther();
  const sticky = page.getByTestId('sticky-row');
  await sticky.getByRole('button', { name: `Undo: keep “${other}”` }).click();
  await expect(otherRow).toBeVisible();
  await removeOther();
  await expect(sticky.getByRole('button', { name: /^Undo/ })).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => deletes.length).toBe(1);
  const left = (await (await page.request.get('/api/admin/quick-terms')).json()) as {
    quickTerms: { text: string }[];
  };
  expect(left.quickTerms.map((q) => q.text)).not.toContain(other);
});

test('✎ on a card in a practice: a fix shows at once in the same round; a card flagged for later waits under "To fix" (D-281)', async ({
  page,
  baseURL,
}, testInfo) => {
  const origin = { Origin: baseURL! };
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-fix-${testInfo.project.name}@example.test` },
    headers: origin,
  });
  // A topic of its own with two cards, so the practice deals exactly these.
  const stamp = `${isMobile(testInfo) ? 'm' : 'd'}${Date.now()}`;
  const topicRes = await page.request.post('/api/admin/topics', {
    data: { slug: `e2e-fix-${stamp}`, name: `E2E fix ${stamp}` },
    headers: origin,
  });
  expect(topicRes.status(), await topicRes.text()).toBe(201);
  const topic = (await topicRes.json()) as { id: number };
  const texts = [`e2e-fix-a-${stamp}`, `e2e-fix-b-${stamp}`];
  for (const [i, text] of texts.entries()) {
    const res = await page.request.post('/api/admin/terms', {
      data: {
        lang: 'en',
        text,
        topicIds: [topic.id],
        firstMeaning: { translations: { he: [`תיקון-${i}-${stamp}`] }, hints: ['A hint.'] },
      },
      headers: origin,
    });
    expect(res.status(), await res.text()).toBe(201);
  }

  await page.goto('/');
  const startCard = page.getByRole('region', { name: 'Your practice' });
  await startCard.getByLabel('Topic', { exact: true }).selectOption(String(topic.id));
  await expect(startCard.getByTestId('dealt')).toHaveText('2cards');
  await expect(startCard.getByTestId('count-line')).toHaveText('all that’s left');
  await startCard.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/\/practice$/);

  // ✎ opens "Fix this card": the term's text, fixed and saved, is on the card at once.
  const front = page.getByTestId('front-text');
  const first = (await front.textContent())!;
  const progress = await page.getByTestId('progress').textContent();
  await page.getByTestId('fix-card').click();
  const sheet = page.getByRole('dialog', { name: /Fix this card/ });
  const text = sheet.getByLabel('Text (front of the card)', { exact: true });
  await expect(text).toHaveValue(first);
  await text.fill(`${first}-fixed`);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(front).toHaveText(`${first}-fixed`);
  await expect(page.getByTestId('progress')).toHaveText(progress!);
  const lookup = await page.request.get(`/api/admin/terms/lookup?lang=en&text=${first}-fixed`);
  expect(((await lookup.json()) as { term: unknown }).term).not.toBeNull();

  // Full editor: in the same window (an installed app on an iPhone has no tabs), and "Back to the
  // practice" returns to the same card, as it is now (D-284).
  await page.getByTestId('fix-card').click();
  await sheet.getByRole('link', { name: 'Full editor' }).click();
  await expect(page).toHaveURL(/\/admin\/terms\/[^/?]+\?view=he$/);
  const editorText = page.getByLabel('Text (front of the card)', { exact: true });
  await expect(editorText).toHaveValue(`${first}-fixed`);
  await editorText.fill(`${first}-full`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/admin/terms/lookup?lang=en&text=${first}-full`)
          ).json()) as { term: unknown }
        ).term,
    )
    .not.toBeNull();
  await page.getByRole('button', { name: 'Back to the practice' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(front).toHaveText(`${first}-full`);
  await expect(page.getByTestId('progress')).toHaveText(progress!);

  // The next card is flagged for later, with a note.
  await page.keyboard.press('d');
  await page.keyboard.press('Enter');
  const second = texts.find((t) => t !== first)!;
  await expect(front).toHaveText(second);
  await page.getByTestId('fix-card').click();
  await sheet.getByRole('button', { name: 'Flag for later' }).click();
  await sheet.getByLabel('What to fix (optional)').fill('the hint says too little');
  await sheet.getByRole('button', { name: 'Flag', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText(/^Flagged · \d+ to fix$/)).toBeVisible();

  // It waits under "To fix" on Quick terms, and ✓ marks it fixed.
  await page.goto('/admin/quick-terms');
  const flagged = page.getByTestId('card-flag').filter({ hasText: second });
  await expect(flagged).toContainText('the hint says too little');
  await expect(flagged).toContainText('EN → HE');
  await expect(flagged.getByRole('link', { name: `Fix “${second}”` })).toHaveAttribute(
    'href',
    /\?view=he$/,
  );
  await flagged.getByRole('button', { name: `Mark “${second}” fixed` }).click();
  await expect(flagged).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (
          (await (await page.request.get('/api/admin/card-flags')).json()) as {
            cardFlags: { text: string }[];
          }
        ).cardFlags.map((f) => f.text),
      { timeout: 12_000 },
    )
    .not.toContain(second);

  // Its topic leaves Home again.
  await page.request.patch(`/api/admin/topics/${topic.id}`, {
    data: { isActive: false },
    headers: origin,
  });
});

test('back from the admin sign-in (Cloudflare Access), Home opens with the quick-term panel open', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  // Where the panel sends an expired sign-in, so Access asks for its code and returns here.
  await page.goto('/admin/back-to-quick-term');
  await expect(page).toHaveURL(/\/$/);
  const dialog = page.getByRole('dialog', { name: 'Quick terms' });
  await expect(dialog.getByLabel('Term')).toBeVisible();
});

test('the Home page\'s "+" key is at the bottom right in English and in Hebrew, clear of the footer\'s links (D-274)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  for (const [locale, name] of [
    ['en', 'Add a quick term'],
    ['he', 'הוספת מונח מהירה'],
  ] as const) {
    await page.goto('/');
    await page.evaluate((l) => localStorage.setItem('myvocab.locale', l), locale);
    await page.reload();
    const key = (await page.getByRole('button', { name }).boundingBox())!;
    // The page's own width: without a scrollbar.
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    expect(width - (key.x + key.width), locale).toBeLessThan(48);
    // At the end of the page, the footer's links are above the key.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const shown = (await page.getByRole('button', { name }).boundingBox())!;
    for (const link of await page.locator('footer a').all()) {
      const box = (await link.boundingBox())!;
      expect(box.y + box.height, `${locale}: ${await link.textContent()}`).toBeLessThanOrEqual(
        shown.y,
      );
    }
  }
});

test('Audit log: From and To are as wide as Action and Entity type, inside the screen', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  await page.goto('/admin/audit');
  const box = async (label: string) =>
    (await page.getByLabel(label, { exact: true }).boundingBox())!;
  const [action, type, from, to] = await Promise.all([
    box('Action (prefix)'),
    box('Entity type'),
    box('From'),
    box('To'),
  ]);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(to.x + to.width).toBeLessThanOrEqual(width);
  expect(from.x + from.width).toBeLessThanOrEqual(to.x);
  if (isMobile(testInfo)) {
    // Each date field fills the same column as the field above it (the ✕ sits inside that one).
    expect(Math.abs(from.x - action.x)).toBeLessThan(2);
    expect(Math.abs(to.x - type.x)).toBeLessThan(2);
    expect(Math.abs(to.x + to.width - (type.x + type.width))).toBeLessThan(2);
  }
  // Refresh: a round ↻ on phones, the word on wider screens.
  const refresh = page.getByRole('button', { name: 'Refresh' });
  await expect(refresh).toBeVisible();
  if (isMobile(testInfo)) {
    await expect(refresh.locator('svg')).toBeVisible();
    await expect(refresh.getByText('Refresh')).toBeHidden();
  } else await expect(refresh).toHaveText('Refresh');
});

test('the term editor says when a term was changed in another tab, and keeps what was typed (D-242)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-other-tab-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  const text = `e2e-tab-${testInfo.project.name}-${Date.now()}`;
  await page.goto('/admin/terms/new');
  await page.getByLabel('Text (front of the card)', { exact: true }).fill(text);
  const box = page.getByRole('combobox', { name: 'Add to Hebrew translations' });
  await box.fill(`לשונית-${text}`);
  await box.press('Enter');
  // At once, while it is still being looked up: Create takes it from its box.
  await page.getByRole('button', { name: 'Create and open the editor' }).click();
  await expect(page).toHaveURL(/\/admin\/terms\/[0-9a-f-]{36}$/);
  const field = page.getByLabel('Text (front of the card)', { exact: true });
  await expect(field).toHaveValue(text);

  // The same term in a second tab.
  const other = await page.context().newPage();
  await other.goto(page.url());
  const hint = other.getByTestId('meaning-1').getByRole('textbox', { name: 'Add: Hints' });

  // Typed here, not saved; then a hint is saved there.
  await field.fill(`${text}-typed`);
  await hint.fill('A synthetic hint.');
  await hint.press('Enter');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(other.getByTestId('unsaved-count')).toHaveText('');
  await other.close();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('What you typed is still here');
  await expect(field).toHaveValue(`${text}-typed`);
  await page.getByRole('button', { name: 'Load the saved version' }).click();
  await expect(page.getByTestId('meaning-1').getByLabel('Hints 1')).toHaveValue(
    'A synthetic hint.',
  );
  await expect(field).toHaveValue(text);
});

test('Resolve: two meanings that are one, and a translation on the wrong one, fixed side by side (D-288)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-resolve-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  const headers = { Origin: baseURL! };
  // Made-up terms, unique per run: a Hebrew tag from the time's digits.
  const tag = `${isMobile(testInfo) ? 'נ' : 'ד'}${[...String(Date.now()).slice(-7)]
    .map((d) => 'אבגדהוזחטי'[Number(d)])
    .join('')}`;
  const en = `e2e-resolve-${testInfo.project.name}-${Date.now()}`;
  const [right, wrong, other] = [`כסת-${tag}`, `שבצ-${tag}`, `e2e-other-${tag}`];
  // The glosses' shared word, unique per run too: words in 4 glosses or more don't count (D-290),
  // and every run adds these glosses again.
  const word = `${isMobile(testInfo) ? 'm' : 'd'}${[...String(Date.now()).slice(-7)]
    .map((d) => 'abcdefghij'[Number(d)])
    .join('')}`;
  // Long, so it wraps to more lines than the glosses beside it.
  const firstGloss = `A synthetic cover for ${word}, sewn from placeholder fabric and laid over furniture during storage`;
  const create = await page.request.post('/api/admin/terms', {
    data: { lang: 'en', text: en },
    headers,
  });
  expect(create.status(), await create.text()).toBe(201);
  const { termId } = (await create.json()) as { termId: string };
  // Its first meaning, right; a second one, the same meaning again with a wrong translation, which
  // another term's meaning has too.
  for (const meaning of [
    { glosses: { en: firstGloss }, translations: { he: [right] } },
    { glosses: { en: `A cover on a ${word}` }, translations: { he: [wrong] } },
  ]) {
    const res = await page.request.post(`/api/admin/terms/${termId}/meanings`, {
      data: { meaning },
      headers,
    });
    expect(res.status(), await res.text()).toBe(201);
  }
  const second = await page.request.post('/api/admin/terms', {
    data: { lang: 'en', text: other },
    headers,
  });
  const otherId = ((await second.json()) as { termId: string }).termId;
  await page.request.post(`/api/admin/terms/${otherId}/meanings`, {
    data: { meaning: { glosses: { en: 'Small squares in rows' }, translations: { he: [wrong] } } },
    headers,
  });

  // From the term editor's first meaning.
  await page.goto(`/admin/terms/${termId}`);
  // The term's own field is at least 1.5 lines tall: a field cuts off what rises above its line, and
  // Arabic marks stacked over a tall letter (the sukun on ش) did at text-3xl's 1.2.
  const termField = page.locator('input[data-field="text"]');
  await expect(termField).toHaveValue(en);
  const [lineHeight, fontSize] = await termField.evaluate((e) =>
    [getComputedStyle(e).lineHeight, getComputedStyle(e).fontSize].map(parseFloat),
  );
  expect(lineHeight / fontSize).toBeGreaterThanOrEqual(1.5);
  await page.getByTestId('meaning-1').getByRole('link', { name: 'Resolve…' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/meanings/around/${termId}$`));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(en);
  const column = (letter: string) => page.getByTestId(`meaning-${letter}`);
  await expect(column('C').getByRole('button', { name: new RegExp(other) })).toBeVisible();
  await expect(page.getByTestId('resolve-notes')).toContainText('A and B may be the same');
  if (!isMobile(testInfo)) {
    // Side by side, each field is level with the same field of the meanings beside it: A's long
    // gloss leaves room under B's and C's, so their Hebrew gloss and Hebrew terms start on A's line.
    const top = async (letter: string, text: string) =>
      (await column(letter).getByText(text, { exact: true }).boundingBox())!.y;
    const glossHeight = async (letter: string) =>
      (await column(letter).getByLabel('Gloss · English').boundingBox())!.height;
    expect(await glossHeight('A')).toBeGreaterThan((await glossHeight('B')) + 10);
    // Each column is wide enough for its meaning's ID on one line.
    for (const letter of ['A', 'B', 'C']) {
      const id = column(letter).locator('[translate="no"]').first();
      expect((await id.boundingBox())!.height, `${letter}: ID on one line`).toBeLessThan(20);
    }
    const labels = (letter: string) => [`Meaning ${letter}`, 'Gloss · Hebrew', 'Hebrew'];
    // The columns on A's line (at this width C may wrap to the next one, with its own rows).
    const beside = [];
    for (const letter of ['B', 'C'])
      if ((await top(letter, `Meaning ${letter}`)) === (await top('A', 'Meaning A')))
        beside.push(letter);
    expect(beside).toContain('B');
    for (const [i, label] of labels('A').entries()) {
      const a = await top('A', label);
      for (const letter of beside) {
        const text = labels(letter)[i]!;
        expect(Math.abs((await top(letter, text)) - a), `${letter}: ${text}`).toBeLessThan(1);
      }
    }
  }

  // The wrong translation off B, then B merged into A, keeping A's gloss.
  await column('B')
    .getByRole('button', { name: new RegExp(wrong) })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Take off this meaning/ })
    .click();
  await page.getByRole('button', { name: 'Merge B into A…' }).click();
  const ask = page.getByRole('dialog', { name: 'Merge B into A?' });
  await expect(ask.getByRole('radio', { name: firstGloss })).toBeChecked();
  await ask.getByRole('button', { name: 'Merge' }).click();
  await expect(column('B')).toContainText('Merged into A');
  await expect(page.getByTestId('unsaved-count')).toHaveText('2 unsaved changes');

  if (isMobile(testInfo)) {
    await page.getByRole('button', { name: 'Review and save' }).click();
    const review = page.getByRole('dialog', { name: 'Save these changes?' });
    await expect(review).toContainText('B merged into A; B is deleted.');
    await review.getByRole('button', { name: 'Save', exact: true }).click();
  } else {
    await expect(page.getByTestId('resolve-review')).toContainText(
      'B merged into A; B is deleted.',
    );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
  }
  await expect(page.getByText('Meanings saved')).toBeVisible();
  await expect(page.getByTestId('unsaved-count')).toHaveText('');

  // Saved: one meaning left on the term, with its own translation; the other term keeps its own.
  const term = (await (await page.request.get(`/api/admin/terms/${termId}`)).json()) as {
    meanings: { glosses: Record<string, string>; terms: { text: string }[] }[];
  };
  expect(term.meanings).toHaveLength(1);
  expect(term.meanings[0]!.glosses.en).toBe(firstGloss);
  expect(term.meanings[0]!.terms.map((t) => t.text)).toEqual([right]);
  const kept = (await (await page.request.get(`/api/admin/terms/${otherId}`)).json()) as {
    meanings: { terms: { text: string }[] }[];
  };
  expect(kept.meanings[0]!.terms.map((t) => t.text)).toEqual([wrong]);
});

test('Meanings: every meaning in a table, the two that may be one warned; a row opens Resolve on it (D-289)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-meanings-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  const headers = { Origin: baseURL! };
  const tag = `${isMobile(testInfo) ? 'נ' : 'ד'}${[...String(Date.now()).slice(-7)]
    .map((d) => 'אבגדהוזחטי'[Number(d)])
    .join('')}`;
  const make = async (text: string) => {
    const res = await page.request.post('/api/admin/terms', {
      data: { lang: 'en', text },
      headers,
    });
    expect(res.status(), await res.text()).toBe(201);
    return ((await res.json()) as { termId: string }).termId;
  };
  const add = async (termId: string, meaning: object) => {
    const res = await page.request.post(`/api/admin/terms/${termId}/meanings`, {
      data: { meaning },
      headers,
    });
    expect(res.status(), await res.text()).toBe(201);
    return ((await res.json()) as { meanings: { meaningId: string }[] }).meanings.at(-1)!.meaningId;
  };
  // Their glosses' shared word, unique per run: words in 4 glosses or more don't count (D-290).
  const word = `מפ${tag}`;
  // The map mix-up, made up: B and C share no term, but each shares one with A.
  const first = await make(`e2e-list-a-${tag}`);
  await add(first, { glosses: { he: 'שרטוט דרכים' }, translations: { he: [`כסת-${tag}`] } });
  const b = await add(first, {
    glosses: { he: `כיסוי ל${word}` },
    translations: { he: [`שבצ-${tag}`] },
  });
  const second = await make(`e2e-list-c-${tag}`);
  const c = await add(second, {
    glosses: { he: `בד על ${word}` },
    translations: { he: [`כסת-${tag}`] },
  });

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await openNav(page, 'Meanings');
  await page.getByLabel('Text or ID').fill(tag);
  await expect(page.getByTestId('meanings-count')).toHaveText('3 meanings · 2 with warnings');
  const row = (id: string) => page.locator(`#meaning-row-${id}`);
  await expect(row(b)).toHaveAttribute('data-warned', 'true');
  await expect(row(b)).toContainText(b);
  await expect(row(b)).toContainText('May be the same meaning as (Hebrew glosses share');
  await expect(row(c)).toHaveAttribute('data-warned', 'true');
  // Warnings first: the two warned rows lead.
  const warned = page.locator('[data-testid="meaning-row"][data-warned]');
  await expect(warned).toHaveCount(2);

  // Not a problem (D-290): ✓ marks the pair's warning reviewed, on both rows; Undo takes it back.
  const review = row(b).getByRole('button', { name: 'Not a problem: mark it reviewed' });
  await review.click();
  await expect(page.getByTestId('meanings-count')).toHaveText('3 meanings · 0 with warnings');
  await expect(row(c)).not.toHaveAttribute('data-warned');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('meanings-count')).toHaveText('3 meanings · 2 with warnings');
  await review.click();
  await expect(page.getByTestId('meanings-count')).toHaveText('3 meanings · 0 with warnings');
  await page.getByLabel('Show reviewed').check();
  await expect(row(b).getByTestId('meaning-warning')).toHaveAttribute('data-reviewed', 'true');
  await row(b).getByRole('button', { name: 'Show this warning again' }).click();
  await expect(page.getByTestId('meanings-count')).toHaveText('3 meanings · 2 with warnings');

  await row(b).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/admin/meanings/around/${first}\\?meaning=${b}$`));
  const opened = page.getByTestId('meaning-B');
  await expect(opened).toHaveClass(/outline-accent/);
  await expect(opened.getByRole('heading', { name: 'Meaning B' })).toBeVisible();
  await expect(opened).toContainText(`ID${b}`);
  await page.getByRole('button', { name: 'Back to Meanings' }).click();
  await expect(page).toHaveURL(/\/admin\/meanings$/);
});

test('Swagger is there for admins only', async ({ page, baseURL }, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-docs-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  const docs = await page.request.get('/api/admin/docs');
  expect(docs.status()).toBe(200);
  expect(docs.headers()['content-security-policy']).toContain("script-src 'self'");
  expect((await page.request.get('/api/admin/openapi.json')).status()).toBe(200);
  await page.request.post('/api/test/session', {
    data: { role: 'user', email: `e2e-docs-user-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect((await page.request.get('/api/admin/docs')).status()).toBe(403);
});

test('a learner is refused by the admin area', async ({ page, baseURL }, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'user', email: `e2e-not-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Admins only' })).toBeVisible();
  expect((await page.request.get('/api/admin/stats')).status()).toBe(403);
});

test('CSV import: a dry run with errors and warnings, then a commit', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-import-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  const suffix = `${testInfo.project.name}-${Date.now()}`;
  const header = 'meaning,lang,text,card,gloss_en';
  // Synthetic rows: one error (a card cell that isn't true or false), and a good term.
  const okRows = [
    `m1,en,csv-ok-${suffix},true,One synthetic meaning`,
    `m1,he,מילה-${suffix},false,`,
  ];
  const bad = [header, `m2,en,csv-bad-${suffix},maybe,x`, ...okRows].join('\n');
  const good = [header, ...okRows].join('\n');
  const fileInput = () => page.getByLabel('CSV file (a large file is sent in parts)');
  const importButton = () => page.getByRole('button', { name: 'Import', exact: true });

  expect((await page.request.get('/api/admin/import/template')).status()).toBe(200);
  await page.goto('/admin/import');

  await fileInput().setInputFiles({
    name: 'bad.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(bad),
  });
  await page.getByRole('button', { name: 'Check the file (dry run)' }).click();
  await expect(page.getByText('1 error')).toBeVisible();
  await expect(importButton()).toBeDisabled();

  await fileInput().setInputFiles({
    name: 'good.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(good),
  });
  await page.getByRole('button', { name: 'Check the file (dry run)' }).click();
  await expect(page.getByText('No errors. You can import this file.')).toBeVisible();
  await importButton().click();
  await expect(page.getByRole('heading', { name: 'Import complete' })).toBeVisible();

  await page.goto('/admin/terms');
  await page.getByLabel('Search', { exact: true }).fill(`csv-ok-${suffix}`);
  await expect(page.getByRole('link', { name: `csv-ok-${suffix}`, exact: true })).toBeVisible();
});

test('charts side by side share their zero line, whatever is above or below them (D-222)', async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(isMobile(testInfo), 'one column on phones');
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-charts-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  // The bottom of each chart, by row of cards (cards whose tops match are side by side).
  const baselines = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('main li svg[role="img"]')].map((svg) => {
        const card = svg.closest('li')!.getBoundingClientRect();
        return {
          row: Math.round(card.top),
          bottom: Math.round(svg.getBoundingClientRect().bottom),
        };
      }),
    );
  const sameInEachRow = (charts: { row: number; bottom: number }[]) => {
    const rows = new Map<number, number[]>();
    for (const c of charts) rows.set(c.row, [...(rows.get(c.row) ?? []), c.bottom]);
    const pairs = [...rows.values()].filter((b) => b.length > 1);
    expect(pairs.length).toBeGreaterThan(0);
    for (const bottoms of pairs) expect(new Set(bottoms).size).toBe(1);
  };
  for (const path of ['/admin/usage', '/admin/learners']) {
    await page.goto(path);
    await expect(page.locator('main li svg[role="img"]').first()).toBeVisible();
    sameInEachRow(await baselines());
    // A longer text above one chart (as with a wrapped note) moves both, not one.
    await page.evaluate(() => {
      const top = document.querySelector('main li > div')!;
      top.insertAdjacentHTML('beforeend', '<p>one more line</p><p>and another</p>');
    });
    sameInEachRow(await baselines());
  }
});

test('a direction the admin turns off leaves Home at once, and comes back (D-259)', async ({
  page,
  baseURL,
}, testInfo) => {
  const res = await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-dir-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect(res.status()).toBe(200);
  const box = (name: RegExp) =>
    page.getByRole('region', { name: 'Practice directions' }).getByRole('checkbox', { name });
  const heEn = box(/^Hebrew → English,/);
  const enHe = box(/^English → Hebrew,/);
  const offered = async () => {
    await page.goto('/');
    const select = page.getByLabel('Direction', { exact: true });
    await expect(select).toBeVisible();
    return select.locator('option').allTextContents();
  };
  const all = await offered();
  const option = 'Hebrew → English (trans.)';
  expect(all).toContain(option);

  await page.goto('/admin/languages');
  await heEn.click();
  await expect(heEn).not.toBeChecked();
  expect(await offered()).toEqual(all.filter((o) => o !== option));

  await page.goto('/admin/languages');
  await expect(heEn).not.toBeChecked();
  // The default direction stays on, and the page says why.
  await enHe.click();
  await expect(page.getByText(/is the default direction\. Choose another/)).toBeVisible();
  await expect(enHe).toBeChecked();
  await heEn.click();
  await expect(heEn).toBeChecked();
  expect(await offered()).toEqual(all);
});

test('an inactive language nothing uses is deleted from the Languages page, after asking (D-295)', async ({
  page,
  baseURL,
}, testInfo) => {
  const headers = { Origin: baseURL! };
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-lang-del-${testInfo.project.name}@example.test` },
    headers,
  });
  // A made-up language per project (both run on one database).
  const [code, name] = isMobile(testInfo) ? ['qm', 'Sample M'] : ['qd', 'Sample D'];
  const made = await page.request.post('/api/admin/languages', {
    data: { code, name, nativeName: name, nameHe: 'דוגמה', dir: 'ltr', script: 'Latn' },
    headers,
  });
  expect(made.status()).toBe(201);
  await page.goto('/admin/languages');
  await expect(page.getByRole('button', { name: 'Delete English' })).toHaveCount(0);
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  const dialog = page.getByRole('dialog', { name: `Delete ${name}?` });
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(`${name} deleted`)).toBeVisible();
  await expect(page.getByRole('button', { name: `Delete ${name}` })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Languages' })).not.toContainText(name);
});

test('terms with the same letters and other vowels are separate; without vowels is refused with a link (D-269)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-vowels-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  // Made-up letters, made unique per run with letters for the digits of the time.
  const tag = `${isMobile(testInfo) ? 'נ' : 'ד'}${[...String(Date.now()).slice(-7)]
    .map((d) => 'אבגדהוזחטי'[Number(d)])
    .join('')}`;
  const [first, second, bare] = [`קֶלֶמ-${tag}`, `קַלָּמ-${tag}`, `קלמ-${tag}`];
  for (const text of [first, second]) {
    const res = await page.request.post('/api/admin/terms', {
      data: { lang: 'he', text },
      headers: { Origin: baseURL! },
    });
    expect(res.status(), await res.text()).toBe(201);
  }

  await page.goto('/admin/terms/new');
  await page.getByLabel('Language').selectOption('he');
  await page.getByLabel('Text (front of the card)', { exact: true }).fill(bare);
  await page.getByRole('button', { name: 'Create and add another' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('which have vowels: write this one with vowels too');
  await alert.getByRole('link', { name: `Open “${second}”` }).click();
  await expect(page).toHaveURL(/\/admin\/terms\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel('Text (front of the card)', { exact: true })).toHaveValue(second);
});

test('a page left open across a deploy still draws the card previews styled', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-stale-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  await page.goto('/admin/terms');
  await page.getByLabel('Search', { exact: true }).fill('sample-word-2');
  const link = page.getByRole('link', { name: 'sample-word-2', exact: true });
  await expect(link).toBeVisible();
  // A deploy removes the old stylesheet; the site then answers its address with the app's page.
  await page.route(/\.css(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><p>app</p>' }),
  );
  await link.click();
  await expect(page).toHaveURL(/\/admin\/terms\/[0-9a-f-]{36}$/);
  for (const side of ['Front', 'Back']) {
    const face = page.frameLocator(`iframe[title="${side}"]`).locator('.flip-card__face').first();
    await expect(face).toHaveCSS('backface-visibility', 'hidden');
  }
});

test('Storage shows the database by type, measured on demand (D-294)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-storage-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  await page.goto('/admin/usage');
  await page.getByRole('link', { name: 'See what takes the space in Storage' }).click();
  await expect(page.getByRole('heading', { name: 'Storage', level: 1 })).toBeVisible();
  const database = page.getByTestId('storage-database');
  const measure = database.getByRole('button', { name: 'Measure now' });
  // The other project may have measured in the last 10 minutes: then the button waits.
  if (await measure.isEnabled()) await measure.click();
  await expect(database.getByText(/^again from /)).toBeVisible();
  await expect(page.getByTestId('storage-composition')).toBeVisible();
  const groups = page.getByTestId('storage-groups');
  const vocabulary = groups.getByRole('button', { name: 'Vocabulary: show its tables' });
  await vocabulary.click();
  await expect(groups.getByRole('rowheader', { name: 'terms', exact: true })).toBeVisible();
  await expect(groups.getByRole('rowheader', { name: /Free space and overhead/ })).toBeVisible();
  // GitHub reports through the backup workflow, which the test server doesn't run.
  await expect(page.getByText(/GitHub not reported yet/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to Usage' }).click();
  await expect(page.getByRole('heading', { name: 'Usage', level: 1 })).toBeVisible();
});

test('the built-in "Other" is last on the Topics page with nothing to set, and last in the practice picker (D-298)', async ({
  page,
  baseURL,
}, testInfo) => {
  await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-other-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  await page.goto('/admin/topics');
  const rows = page.getByRole('list', { name: 'Topics' }).getByRole('listitem');
  const other = rows.last();
  await expect(other.getByText('Other', { exact: true })).toBeVisible();
  await expect(other.getByText('Terms with no topic')).toBeVisible();
  await expect(other.getByRole('button')).toHaveCount(0);
  await expect(other.getByRole('checkbox')).toHaveCount(0);

  await page.goto('/');
  const picker = page
    .getByRole('region', { name: 'Your practice' })
    .getByLabel('Topic', { exact: true });
  await expect(picker.locator('option').last()).toHaveText(/^Other/);
});
