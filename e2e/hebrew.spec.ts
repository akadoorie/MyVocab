import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import { swipe } from './touch';

// The Hebrew UI (D-080): the default for a first visit, right-to-left, mirrored where direction
// matters. Synthetic seed/sample.csv data only.

// A first visit: nothing saved, so no English (playwright.config.ts saves it for other specs).
test.use({ storageState: { cookies: [], origins: [] } });

test('a first visit is in Hebrew, right-to-left, and switches to English', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'he');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const startCard = page.getByRole('region', { name: 'התרגול שלכם' });
  await expect(startCard.getByText('5 כרטיסיות לדוגמה עכשיו', { exact: false })).toBeVisible();
  await expect(startCard.getByLabel('כיוון', { exact: true }).locator('option:checked')).toHaveText(
    'אנגלית ← עברית (תרגום)',
  );

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  // The Home header switch shows the other language's short code ("En" / "עב") and is named in
  // that language; the choice is remembered.
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'English' }).locator('[data-shown]'),
  ).toHaveText('En');
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('region', { name: 'Your practice' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Your practice' })).toBeVisible();
  await page.getByRole('button', { name: 'עברית' }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

for (const who of ['guest', 'user'] as const) {
  test(`switching the language moves nothing up or down on Home (${who}, D-201)`, async ({
    page,
    baseURL,
  }, testInfo) => {
    if (who === 'user') {
      const res = await page.request.post('/api/test/session', {
        data: { role: 'user', email: `e2e-home-${testInfo.project.name}@example.test` },
        headers: { Origin: baseURL! },
      });
      expect(res.status()).toBe(200);
    }
    const places = () =>
      page
        .getByRole('main')
        .evaluate((main) =>
          [...main.querySelectorAll('section, .deck, select, .btn3d, h2, li, nav a, details')]
            .filter((e) => !e.closest('[aria-hidden=true]') && e.getClientRects().length > 0)
            .map((e) => [e.tagName, Math.round(e.getBoundingClientRect().top)]),
        );
    const widths = testInfo.project.name === 'mobile' ? [320, 360, 390, 430] : [768, 1024, 1280];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await expect(page.locator('.deck')).toBeVisible();
      if (who === 'user' && width === widths[0]) await page.locator('summary').click();
      const before = await places();
      expect(before.length).toBeGreaterThan(8);
      const lang = await page.locator('html').getAttribute('lang');
      await page.getByTestId('language-switch').click();
      await expect(page.locator('html')).not.toHaveAttribute('lang', lang!);
      expect(await places(), `at ${width}px`).toEqual(before);
    }
  });
}

test('switching the language keeps what was chosen on the page; leaving it does not (D-250)', async ({
  page,
  baseURL,
}, testInfo) => {
  const switchLanguage = async () => {
    const lang = await page.locator('html').getAttribute('lang');
    await page.getByTestId('language-switch').click();
    await expect(page.locator('html')).not.toHaveAttribute('lang', lang!);
  };
  const values = () =>
    page
      .getByRole('main')
      .locator('select, input')
      .evaluateAll((els) => els.map((e) => (e as HTMLSelectElement).value));

  // A guest: the example card stays flipped.
  await page.goto('/');
  await page.getByTestId('demo-card').click();
  await switchLanguage();
  await expect(page.getByTestId('demo-card')).toHaveAttribute('data-side', 'back');

  const res = await page.request.post('/api/test/session', {
    data: { role: 'user', email: `e2e-kept-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect(res.status()).toBe(200);

  for (const path of ['/', '/saved', '/known']) {
    await page.goto(path);
    const selects = page.getByRole('main').locator('select');
    await expect(selects.first()).toBeVisible();
    const defaults = await values();
    // Another choice in every list, and a search where there is one.
    for (const select of await selects.all()) {
      const other = await select.evaluate(
        (s: HTMLSelectElement) =>
          [...s.options].find((o) => !o.disabled && o.value !== s.value)?.value,
      );
      if (other) await select.selectOption(other);
    }
    const search = page.getByRole('searchbox');
    if (path !== '/') await search.fill('zz');
    const chosen = await values();
    expect(chosen).not.toEqual(defaults);
    for (let i = 0; i < 2; i++) {
      await switchLanguage();
      expect(await values(), path).toEqual(chosen);
    }
    // Left and opened again, the page starts over as before.
    await page.getByRole('contentinfo').getByRole('link').first().click();
    await expect(page).toHaveURL(/\/privacy$/);
    // The address changes a moment before the page does; going back in between never leaves the page.
    await expect(selects).toHaveCount(0);
    await page.goBack();
    await expect(selects.first()).toBeVisible();
    await expect.poll(values).toEqual(defaults);
  }
});

test('a Hebrew practice: Hebrew buttons in the English order, Flip still bottom-right, direction on the left', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'התרגול שלכם' })
    .getByRole('button', { name: 'התחלת תרגול' })
    .click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.getByTestId('progress')).toHaveText('סבב 1 · כרטיסיה 1/5 · 0 ידועים');
  await expect(page.getByRole('button', { name: 'לא ידעתי הצג בסבב הבא' })).toBeVisible();

  const box = async (name: string) =>
    (await page.getByRole('button', { name, exact: true }).last().boundingBox())!;
  // The same order as in English (D-096): Back on the left, red, orange, green (D-100), Next on the right.
  const next = await box('הבא');
  const back = await box('הקודם');
  expect(back.x).toBeLessThan(next.x);
  const green = await box('ידעתי לא להציג שוב (התחברו כדי להפעיל)');
  const red = await box('לא ידעתי הצג בסבב הבא');
  expect(red.x).toBeLessThan(green.x);

  const card = (await page.getByTestId('flip-card').boundingBox())!;
  const flip = (await page
    .getByTestId('flip-card')
    .getByRole('button', { name: 'היפוך' })
    .first()
    .boundingBox())!;
  expect(flip.x + flip.width / 2).toBeGreaterThan(card.x + card.width / 2);
  // The direction label stays on the card's left too.
  const chip = (await page.getByTestId('flip-card').getByText('EN → HE').first().boundingBox())!;
  expect(chip.x + chip.width / 2).toBeLessThan(card.x + card.width / 2);

  // Keyboard (desktop): like the buttons, → is Next and ← is Back.
  if (testInfo.project.name === 'desktop') {
    await page.getByRole('button', { name: 'לא ידעתי הצג בסבב הבא' }).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('progress')).toHaveText(/כרטיסיה 2\/5/);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('progress')).toHaveText(/כרטיסיה 1\/5/);
  }
});

test('on touch in Hebrew, the swipes match the buttons: left is Next, right is Back', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'התרגול שלכם' })
    .getByRole('button', { name: 'התחלת תרגול' })
    .click();
  const progress = page.getByTestId('progress');
  await expect(progress).toHaveText(/כרטיסיה 1\/5/);
  await page.getByRole('button', { name: 'לא ידעתי הצג בסבב הבא' }).click();
  await swipe(page, -160);
  await expect(progress).toHaveText(/כרטיסיה 2\/5/);
  await swipe(page, 160);
  await expect(progress).toHaveText(/כרטיסיה 1\/5/);
});

test("the card's labels follow its languages, not the app's: English hints, Hebrew answer labels (D-229)", async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'התרגול שלכם' })
    .getByRole('button', { name: 'התחלת תרגול' })
    .click();
  // The Sample set's five cards all come up in round 1; go to sample-word-2 (it has a synonym).
  const front = page.getByTestId('front-text');
  await expect(front).toBeVisible();
  for (let n = 1; n <= 5 && (await front.textContent())?.trim() !== 'sample-word-2'; n++) {
    await page.keyboard.press('d');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('progress')).toHaveText(new RegExp(`כרטיסיה ${n + 1}/5`));
  }
  await expect(front).toHaveText('sample-word-2');

  // An English term: its hints' labels in English, left to right, in the Hebrew app.
  await page.keyboard.press('h');
  const line = page.getByTestId('front-hints').getByTestId('card-synonyms').first();
  await expect(line).toContainText('Synonyms: sample-synonym-2');
  expect(await line.evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');

  // A Hebrew answer: the back's labels in Hebrew (from the languages table).
  await page.keyboard.press('f');
  await expect(page.getByTestId('flip-card')).toHaveAttribute('data-side', 'back');
  await expect(page.getByTestId('back-meaning-1')).toContainText('תרגום');
});

test('switching the language keeps the page where it was scrolled to', async ({
  page,
}, testInfo) => {
  // On a phone (desktop's Home is too short to scroll).
  test.skip(testInfo.project.name !== 'mobile');
  await page.goto('/');
  const sw = page.getByTestId('language-switch').first();
  await expect(sw).toBeVisible();
  for (const lang of ['en', 'he']) {
    // Scrolled again on each try: while Home is still filling in, it may be too short to scroll.
    await expect
      .poll(() =>
        page.evaluate(() => {
          window.scrollTo(0, 20);
          return window.scrollY;
        }),
      )
      .toBe(20);
    // Clicked where it is, without scrolling it into view first.
    await sw.dispatchEvent('click');
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    expect(await page.evaluate(() => window.scrollY), lang).toBe(20);
  }
});
