import { expect, test, type APIRequestContext, type Page } from './fixtures';
import { swipe } from './touch';

// Signed-in journey (PRD §17 E2E) with the test-only session endpoint (PRD §12.5), which exists
// only when ENVIRONMENT=test. Synthetic seed/sample.csv data only.

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).last();

async function signIn(page: Page, baseURL: string, email: string) {
  const res = await page.request.post('/api/test/session', {
    data: { role: 'user', email },
    headers: { Origin: baseURL },
  });
  expect(res.status()).toBe(200);
  // Start from a clean slate if an earlier local run left known terms or saved cards behind.
  await page.request.post('/api/me/known/restore', {
    data: { filter: {} },
    headers: { Origin: baseURL },
  });
  const saved = await page.request.get('/api/me/saved');
  for (const c of ((await saved.json()) as { cards: { termId: string; langTarget: string }[] })
    .cards) {
    await page.request.delete(`/api/me/saved/${c.termId}?langTarget=${c.langTarget}`, {
      headers: { Origin: baseURL },
    });
  }
}

async function available(request: APIRequestContext, langSource: string, langTarget: string) {
  const res = await request.get(
    `/api/practices/counts?langSource=${langSource}&langTarget=${langTarget}`,
  );
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { all: number }).all;
}

/** Home has the links to the two lists, on every screen size (D-251). */
async function openFromHome(page: Page, name: string, url: RegExp) {
  const house = page.getByRole('banner').getByRole('link', { name: 'Home' });
  if (new URL(page.url()).pathname !== '/') await house.click();
  await page.getByRole('main').getByRole('link', { name }).click();
  await expect(page).toHaveURL(url);
  // Both lists show the way back (D-157, D-256).
  await expect(page.getByRole('main').getByRole('button', { name: 'Back to Home' })).toBeVisible();
}

test('Know and save → one request at Home → My known terms and My saved cards → a saved-cards practice', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(60_000); // two practices, and the dust and Undo of two lists
  await signIn(page, baseURL!, `e2e-${testInfo.project.name}@example.test`);
  const enHe = await available(page.request, 'en', 'he');
  const enEn = await available(page.request, 'en', 'en');
  const progressRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/me/practice-progress') && r.method() === 'POST')
      progressRequests.push(r.postData() ?? '');
  });

  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  await expect(page.getByText('Sign-in with Google to remember')).toHaveCount(0);

  // Amounts above the available count are greyed out (D-057); the default 10 always stays.
  const startCard = page.getByRole('region', { name: 'Your practice' });
  // The large number is what Start will deal; beside it, how many there are (D-285).
  await expect(startCard.getByTestId('count-line')).toHaveText(
    enHe > 10 ? `of ${enHe.toLocaleString('en-US')} new` : 'all that’s left',
  );
  await expect(startCard.getByTestId('dealt')).toHaveText(`${Math.min(enHe, 10)}cards`);
  if (enHe < 20)
    await expect(startCard.getByRole('button', { name: 'More cards' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  await startCard.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  if (enHe < 10) await expect(page.getByText(`Only ${enHe} new cards in All topics`)).toBeVisible();
  await expect(page.getByTestId('progress')).toHaveText(
    `Round 1 · Card 1/${Math.min(enHe, 10)} · 0 known`,
  );

  // Save the first card (the bookmark), then Know it.
  const known = ((await page.getByTestId('front-text').textContent()) ?? '').trim();
  expect(known.length).toBeGreaterThan(0);
  await page.getByTestId('bookmark').click();
  await expect(page.getByTestId('bookmark')).toHaveAttribute('data-state', 'saved');
  await button(page, 'I know Never show again').click();
  await expect(page.getByTestId('progress')).toContainText('1 known');
  // The second card: Know · ask again (FR-L27a) counts in the session but is never recorded.
  const askAgain = ((await page.getByTestId('front-text').textContent()) ?? '').trim();
  await button(page, 'I know Show in future').click();
  await expect(page.getByTestId('progress')).toContainText('2 known');
  expect(progressRequests).toEqual([]); // nothing is sent during a practice (D-137)
  await button(page, 'Home').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect.poll(() => progressRequests.length).toBe(1); // one request for the practice
  const body = JSON.parse(progressRequests[0]!) as { known: unknown[]; saved: unknown[] };
  expect(body.known).toHaveLength(1);
  expect(body.saved).toHaveLength(1);

  // It appears in My known terms…
  await openFromHome(page, 'My known terms', /\/known$/);
  const row = page.getByRole('listitem').filter({ hasText: known });
  await expect(row).toBeVisible();
  await expect(row.getByText('Already knew')).toBeVisible();
  await expect(row.getByText('EN → HE:', { exact: false })).toBeVisible();
  await expect(page.getByRole('main').getByText(askAgain, { exact: true })).toHaveCount(0);

  // …and is no longer offered in EN → HE, but still is in EN → EN (its own direction, D-028).
  await expect.poll(() => available(page.request, 'en', 'he')).toBe(enHe - 1);
  expect(await available(page.request, 'en', 'en')).toBe(enEn);

  // My saved cards: the saved card, in the List view and the Cards view.
  await openFromHome(page, 'My saved cards', /\/saved$/);
  await expect(page.getByRole('listitem').filter({ hasText: known })).toBeVisible();
  await expect(page.getByTestId('saved-counter')).toHaveText(/^1 \/ \d+ saved$/);
  await page.getByRole('button', { name: 'Cards', exact: true }).click();
  await expect(page.getByTestId('bookmark')).toHaveAttribute('data-state', 'saved');

  // A "Saved cards" practice deals it, although it is known (FR-L85).
  await page.goto('/');
  await startCard.getByLabel('Topic', { exact: true }).selectOption('saved');
  await expect(startCard.getByTestId('dealt')).toHaveText('1card');
  await expect(startCard.getByTestId('count-line')).toHaveText('all your saved cards');
  await startCard.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.getByTestId('front-text')).toHaveText(known);
  await expect(page.getByTestId('bookmark')).toHaveAttribute('data-state', 'saved');
  await button(page, 'Home').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes' }).click();

  // Return to practices, and remove the saved card: back where we started.
  await openFromHome(page, 'My known terms', /\/known$/);
  // The row turns to dust; until Undo is over the term is still known (D-241).
  const knownRow = page.getByTestId('swipe-row');
  const knownPlace = (await knownRow.boundingBox())!;
  const undoReturn = page.getByRole('button', { name: `Undo: keep “${known}” known` });
  await row.getByRole('button', { name: 'Return to practice' }).click();
  await expect(page.getByTestId('dust')).toHaveCount(1);
  await expect(knownRow).toBeHidden();
  expect(await available(page.request, 'en', 'he')).toBe(enHe - 1);
  await undoReturn.click();
  await expect(page.getByTestId('dust')).toHaveCount(0);
  expect(await knownRow.boundingBox()).toEqual(knownPlace);
  await swipe(page, -knownPlace.width * 0.4, knownRow);
  await expect(knownRow).toBeHidden();
  await undoReturn.click();
  await expect(page.getByTestId('dust')).toHaveCount(0);
  expect(await knownRow.boundingBox()).toEqual(knownPlace);
  await row.getByRole('button', { name: 'Return to practice' }).click();
  await expect(page.getByText('No known terms yet')).toBeVisible();
  await openFromHome(page, 'My saved cards', /\/saved$/); // leaving doesn't wait for Undo
  await expect.poll(() => available(page.request, 'en', 'he')).toBe(enHe);
  // Still in the Cards view. The card turns to dust at once; Undo rebuilds it in the same place
  // (D-234).
  const tile = page.getByTestId('flip-card');
  await expect(tile).toBeVisible();
  const place = await tile.boundingBox();
  await page.getByTestId('bookmark').click();
  await expect(page.getByTestId('dust')).toHaveCount(1);
  await expect(tile).toBeHidden();
  await page.getByRole('button', { name: `Undo: keep “${known}”` }).click();
  await expect(page.getByTestId('dust')).toHaveCount(0);
  expect(await tile.boundingBox()).toEqual(place);
  // Scrolled down, the List / Cards switch stays at the top, with Undo beside it, and the card
  // that comes back is clear of it (D-235).
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width, height: 480 });
  const bar = page.getByTestId('sticky-row');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => (await bar.boundingBox())?.y).toBe(0);
  const barHeight = (await bar.boundingBox())!.height;
  await page.getByTestId('bookmark').dispatchEvent('click');
  const undo = bar.getByRole('button', { name: `Undo: keep “${known}”` });
  await expect(undo).toBeInViewport({ ratio: 1 });
  expect((await bar.boundingBox())!.height).toBe(barHeight); // nothing moves for it
  await expect(page.getByTestId('dust')).toHaveCount(0);
  await undo.click();
  await expect(page.getByTestId('dust')).toHaveCount(0);
  expect((await tile.boundingBox())!.y).toBeGreaterThanOrEqual(
    (await bar.boundingBox())!.y + barHeight,
  );
  await page.setViewportSize(size);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  // Undo while it is still turning to dust; then removed for good, and the server is told.
  const remove = page.getByRole('button', { name: `Remove “${known}” from saved cards` });
  await remove.click();
  // Undo starts on the row, below the switch, and moves up beside it (D-243).
  const undoBar = page.getByTestId('undo-bar');
  const inPlace = async () =>
    (await undoBar.boundingBox())!.y - (await page.getByTestId('sticky-row').boundingBox())!.y;
  expect(await inPlace()).toBeGreaterThan(20);
  await page.getByRole('button', { name: `Undo: keep “${known}”` }).dispatchEvent('click');
  await expect(page.getByTestId('dust')).toHaveCount(0);
  // Swiped left (D-240): a short swipe slides back; past a third of the row it is removed, and Undo
  // brings it back to its own place.
  const savedRow = page.getByTestId('swipe-row');
  const rowPlace = (await savedRow.boundingBox())!;
  await swipe(page, -rowPlace.width * 0.2, savedRow);
  await expect.poll(() => savedRow.boundingBox()).toEqual(rowPlace);
  // Right-to-left, dust past the left edge would widen the page, and a phone would zoom out.
  await page.evaluate(() => (document.documentElement.dir = 'rtl'));
  await swipe(page, -rowPlace.width * 0.4, savedRow);
  await expect(page.getByTestId('dust')).toHaveCount(1);
  expect((await page.getByTestId('dust').boundingBox())!.x).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => window.innerWidth)).toBe(page.viewportSize()!.width);
  await page.evaluate(() => (document.documentElement.dir = 'ltr'));
  await expect(savedRow).toBeHidden();
  await page.getByRole('button', { name: `Undo: keep “${known}”` }).click();
  await expect(page.getByTestId('dust')).toHaveCount(0);
  expect(await savedRow.boundingBox()).toEqual(rowPlace);
  const told = page.waitForResponse(
    (r) => r.request().method() === 'DELETE' && r.url().includes('/api/me/saved/'),
  );
  await remove.click();
  await expect(page.getByText('No saved cards yet')).toBeVisible({ timeout: 10_000 });
  expect((await told).ok()).toBe(true);
});

test('the account page shows the user and the privacy page explains what is stored', async ({
  page,
  baseURL,
}, testInfo) => {
  await signIn(page, baseURL!, `e2e-account-${testInfo.project.name}@example.test`);
  await page.goto('/');
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete my account' })).toBeDisabled();

  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
  await expect(page.getByText('What we store')).toBeVisible();
});
