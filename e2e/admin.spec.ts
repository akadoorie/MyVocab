import { expect, test, type Locator, type Page } from '@playwright/test';

// Admin journey (PRD §17 E2E) with the test-only session (the Access check is skipped in test).
// Synthetic content only.

async function addEntries(page: Page, heading: string, entries: string[]) {
  const section = page.getByRole('region', { name: heading }).first();
  const input = section.getByRole('textbox').last();
  for (const entry of entries) {
    await input.fill(entry);
    await input.press('Enter');
    await expect(section.getByRole('button', { name: `Edit “${entry}”` })).toBeVisible();
  }
}

const nav = (page: Page, name: string): Locator =>
  page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name, exact: true }).first();

async function openNav(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Admin menu' });
  if (await menu.isVisible()) await menu.click();
  await nav(page, name).click();
}

async function count(page: Page, langSource: string, langTarget: string, topic?: number) {
  const res = await page.request.get(
    `/api/practices/counts?langSource=${langSource}&langTarget=${langTarget}`,
  );
  const body = (await res.json()) as { all: number; topics: Record<string, number> };
  return topic === undefined ? body.all : (body.topics[String(topic)] ?? 0);
}

test('admin quick-adds a term with a translation, edits it, previews it, bulk-topics it, trashes and restores it', async ({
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

  // Quick add (PRD §7): the term and its first meaning on one screen.
  await expect(page.getByLabel('Language')).toHaveValue('en');
  await page.getByLabel('Text (front of the card)').fill(text);
  const box = page.getByRole('combobox', { name: 'Add to Hebrew translations' });
  await box.fill(translation);
  await box.press('Enter');
  await expect(page.getByText(translation)).toBeVisible();
  await page.getByRole('button', { name: 'Create and open the editor' }).click();
  await expect(page.getByRole('heading', { name: text, level: 1 })).toBeVisible();

  // The editor: a hint in the meaning box. Sections start closed (D-150): open it from its row.
  const meaning = page.getByTestId('meaning-1');
  await meaning.getByRole('button', { name: /^Meaning 1/ }).click();
  await addEntries(page, 'Hints', ['A **synthetic** hint.']);

  // Preview as learner (D-141): both sides at once, each in a phone-sized frame; EN → HE
  // (translation), then EN → EN (gloss).
  const front = page.frameLocator('iframe[title="Front"]');
  const back = page.frameLocator('iframe[title="Back"]');
  await expect(page.getByRole('heading', { name: 'English → Hebrew · Translation' })).toBeVisible();
  await expect(front.getByTestId('front-text')).toHaveText(text);
  // The hint's **synthetic** is bold on the card, without the marks (D-143).
  await expect(front.locator('.flip-card__front strong', { hasText: 'synthetic' })).toBeVisible();
  await expect(front.locator('.flip-card__front')).toContainText('A synthetic hint.');
  await expect(back.locator('.flip-card__back').getByText(translation)).toBeVisible();
  // The English gloss is on the English card only: the editor shows it once that card is chosen
  // in the header (D-153).
  const glossButton = meaning.getByRole('button', { name: 'Add the English gloss' });
  await expect(glossButton).toBeHidden();
  await page.getByRole('button', { name: 'English, not shown yet' }).click();
  await expect(page.getByRole('heading', { name: 'English → English · Gloss' })).toBeVisible();
  await glossButton.click();
  await meaning.getByRole('textbox', { name: 'Edit the English gloss' }).fill('A synthetic gloss');
  await meaning.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(meaning.getByText('A synthetic gloss')).toBeVisible();
  await expect(back.locator('.flip-card__back').getByText('A synthetic gloss')).toBeVisible();
  await expect(page.getByRole('button', { name: 'English, ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Hebrew, ready' }).click();

  // The translation is a term of its own, created with Card: No; switched on, it plays HE → EN.
  expect(await count(page, 'he', 'en')).toBe(heEn);
  // The open meaning box links it with ↗.
  await expect(meaning.getByRole('link', { name: `Open “${translation}”` })).toBeVisible();
  // Closed, the meaning's row links the terms on it (D-151).
  await meaning.getByRole('button', { name: /^Meaning 1/ }).click();
  await page
    .getByRole('navigation', { name: 'Same meaning · Meaning 1' })
    .getByRole('link', { name: new RegExp(translation) })
    .click();
  await expect(page.getByRole('heading', { name: translation, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^Term details/ }).click();
  await page.getByRole('radio', { name: 'Card: Yes' }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).first().click();
  await expect(page.getByText('Changes saved')).toBeVisible();
  await expect.poll(() => count(page, 'he', 'en')).toBe(heEn + 1);
  // One click back to the term it was opened from.
  await page.getByRole('button', { name: `Back to “${text}”` }).click();
  await expect(page.getByRole('heading', { name: text, level: 1 })).toBeVisible();

  // Bulk topics: tick the term in the list, add it to Home; the topic's count follows.
  const topics = (await (await page.request.get('/api/admin/topics')).json()) as {
    topics: { id: number; slug: string }[];
  };
  const home = topics.topics.find((t) => t.slug === 'home')!.id;
  const inHome = await count(page, 'en', 'he', home);
  await openNav(page, 'Terms');
  await page.getByLabel('Search').fill(text);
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
  await row.getByRole('link', { name: text }).click();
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
  await page.getByLabel('Search').fill(`csv-ok-${suffix}`);
  await expect(page.getByRole('link', { name: new RegExp(`csv-ok-${suffix}`) })).toBeVisible();
});

test('charts side by side share their zero line, whatever is above or below them (D-222)', async ({
  page,
  baseURL,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one column on phones');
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
