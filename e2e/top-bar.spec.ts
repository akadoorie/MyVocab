import { expect, test, type Page } from './fixtures';

// The top bar is the same on every page and in both languages (D-236): nothing in it moves; pages
// other than Home only add the house, in the space beside the logo.

const PAGES = ['/', '/saved', '/known', '/account', '/privacy', '/licenses'];

type Box = { left: number; right: number; top: number; bottom: number };

async function bar(page: Page) {
  const header = page.getByRole('banner');
  await expect(header.getByTestId('language-switch')).toBeVisible();
  return header.evaluate((h) => {
    const box = (e: Element) => {
      const { left, right, top, bottom } = e.getBoundingClientRect();
      return { left, right, top, bottom };
    };
    const logo = h.querySelector('a')!;
    const items = [...h.querySelectorAll('nav > *')].filter((e) => e.getClientRects().length > 0);
    const house = items.find((e) => e.getAttribute('href') === '/');
    const rest = items.filter((e) => e !== house);
    return {
      same: {
        logo: box(logo),
        version: box(h.querySelector('[data-testid=app-version]')!),
        items: rest.map(box),
        height: h.getBoundingClientRect().height,
      },
      house: house ? box(house) : null,
      gap: { left: logo.getBoundingClientRect().right, right: box(rest[0]!).left },
    };
  });
}

for (const who of ['user', 'guest'] as const) {
  test(`the top bar stays put from page to page, in both languages (${who})`, async ({
    page,
    baseURL,
  }, testInfo) => {
    if (who === 'user') {
      const res = await page.request.post('/api/test/session', {
        data: { role: 'user', email: `e2e-bar-${testInfo.project.name}@example.test` },
        headers: { Origin: baseURL! },
      });
      expect(res.status()).toBe(200);
    }
    const widths = testInfo.project.name === 'mobile' ? [360, 375, 390, 430] : [1280];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      const signedIn = page.getByRole('banner').getByRole('button', {
        name: who === 'user' ? /Account menu|תפריט/ : /Google/,
      });
      await expect(signedIn).toBeVisible();
      const home = await bar(page);
      expect(home.house).toBeNull();
      for (const path of PAGES) {
        await page.goto(path);
        await expect(signedIn).toBeVisible();
        // Scrollbars are hidden in these tests; with them, a short page would shift the bar.
        await expect(page.locator('html')).toHaveCSS('scrollbar-gutter', 'stable');
        for (const toggle of [1, 2]) {
          const here = await bar(page);
          expect(here.same, `${path} at ${width}px, switch ${toggle}`).toEqual(home.same);
          if (path !== '/' && (who === 'user' || width >= 640)) {
            expect(here.house!.left).toBeGreaterThanOrEqual(here.gap.left);
            expect(here.house!.right).toBeLessThanOrEqual(here.gap.right);
            // The house, sound and language buttons: one size, one gap (D-237).
            const [sound, language] = here.same.items as [Box, Box];
            for (const b of [sound, language]) {
              expect(b.right - b.left).toBeCloseTo(here.house!.right - here.house!.left, 1);
              expect([b.top, b.bottom]).toEqual([here.house!.top, here.house!.bottom]);
            }
            const gap = language.left - sound.right;
            expect(sound.left - here.house!.right).toBeCloseTo(gap, 1);
            // The logo is text, up to 2px wider on other systems (CI's Linux).
            expect(here.house!.left - here.gap.left).toBeGreaterThanOrEqual(gap - 2.5);
          } else expect(here.house).toBeNull();
          await page.getByTestId('language-switch').click();
        }
      }
    }
  });
}
