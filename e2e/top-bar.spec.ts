import { expect, test, type Page } from './fixtures';

// The top bar is the same on every page and in both languages (D-236): nothing in it moves. On
// Home the house is there too, off.

const PAGES = ['/', '/saved', '/known', '/account', '/privacy', '/licenses'];

type Box = { left: number; right: number; top: number; bottom: number };

async function bar(page: Page) {
  const header = page.getByRole('banner');
  await expect(header.getByTestId('language-switch')).toBeVisible();
  // Measured with the fonts in: a button's text measured in the fallback font is a pixel off.
  await page.evaluate(() => document.fonts.ready);
  return header.evaluate((h) => {
    const box = (e: Element) => {
      const { left, right, top, bottom } = e.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const logo = h.querySelector('a')!;
    const items = [...h.querySelectorAll('nav > *')].filter((e) => e.getClientRects().length > 0);
    return {
      logo: box(logo),
      version: box(h.querySelector('[data-testid=app-version]')!),
      items: items.map(box),
      height: h.getBoundingClientRect().height,
    };
  });
}

for (const who of ['user', 'guest'] as const) {
  test(`the top bar stays put from page to page, in both languages (${who})`, async ({
    page,
    baseURL,
  }, testInfo) => {
    test.setTimeout(90_000); // every page at every width
    if (who === 'user') {
      const res = await page.request.post('/api/test/session', {
        data: { role: 'user', email: `e2e-bar-${testInfo.project.name}@example.test` },
        headers: { Origin: baseURL! },
      });
      expect(res.status()).toBe(200);
    }
    const widths =
      testInfo.project.name === 'mobile' ? [320, 360, 375, 390, 412, 430, 640] : [768, 1280];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const signedIn = page.getByRole('banner').getByRole('button', {
        name: who === 'user' ? /Account menu|תפריט/ : /Google/,
      });
      await expect(signedIn).toBeVisible();
      const home = await bar(page);
      await expect(page.getByRole('banner').getByRole('button', { name: 'Home' })).toBeDisabled();
      // Logo, sound, language, house: side by side, the buttons with one size and one gap (D-237).
      const [sound, language, house, next] = home.items as [Box, Box, Box, Box];
      const gap = language.left - sound.right;
      expect(sound.left - home.logo.right, `beside the logo at ${width}px`).toBeGreaterThan(3);
      expect(house.left - language.right).toBeCloseTo(gap, 1);
      expect(next.left - house.right).toBeGreaterThan(0);
      for (const b of [sound, language, house])
        expect([b.right - b.left, b.top, b.bottom]).toEqual([44, sound.top, sound.bottom]);
      for (const path of PAGES) {
        await page.goto(path);
        await expect(signedIn).toBeVisible();
        // Scrollbars are hidden in these tests; with them, a short page would shift the bar.
        await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'stable');
        for (const toggle of [1, 2]) {
          const here = await bar(page);
          expect(here, `${path} at ${width}px, switch ${toggle}`).toEqual(home);
          await page.getByTestId('language-switch').click();
        }
      }
    }
  });
}

test('going from the app to admin, the logo stays put, the version under it (D-286)', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(90_000);
  const res = await page.request.post('/api/test/session', {
    data: { role: 'admin', email: `e2e-bar-admin-${testInfo.project.name}@example.test` },
    headers: { Origin: baseURL! },
  });
  expect(res.status()).toBe(200);
  // Measured once the version is there and the fonts are loaded (the name is text).
  const place = async (logo: string) => {
    await expect(
      page.getByRole('banner').locator('[data-testid=app-version], [data-testid=live-version]'),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    return page.getByRole('banner').evaluate((h, sel) => {
      const box = (e: Element) => {
        const { left, right, top, bottom } = e.getBoundingClientRect();
        return { left, right, top, bottom };
      };
      const version = box(
        h.querySelector('[data-testid=app-version], [data-testid=live-version]')!,
      );
      return {
        logo: box(h.querySelector(sel)!),
        version: { left: version.left, top: version.top },
      };
    }, logo);
  };
  const widths =
    testInfo.project.name === 'mobile' ? [320, 360, 375, 390, 412, 430, 640] : [768, 1280, 1600];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(page.getByRole('banner').getByTestId('language-switch')).toBeVisible();
    const app = await place('a');
    await page.goto('/admin');
    const logo = page.getByRole('banner').getByRole('button', { name: 'FlipGloss Admin' });
    await expect(logo).toBeVisible();
    await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'stable');
    expect(await place('button'), `at ${width}px`).toEqual(app);
  }
});
