import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './fixtures';

// Accessibility (WCAG 2.2 AA, PRD §15) and the security headers/CSP of the served app (PRD §14.4).
// Synthetic data only.

async function expectNoViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const summary = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
  expect(summary, `${label} accessibility violations`).toEqual([]);
}

function collectCspViolations(page: Page): string[] {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (/Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(msg.text())) {
      violations.push(msg.text());
    }
  });
  return violations;
}

async function session(page: Page, baseURL: string, role: 'user' | 'admin', name: string) {
  const res = await page.request.post('/api/test/session', {
    data: { role, email: `${name}@example.test` },
    headers: { Origin: baseURL },
  });
  expect(res.status()).toBe(200);
}

test('guest pages: no accessibility violations and no CSP violations', async ({ page }) => {
  const csp = collectCspViolations(page);
  await page.goto('/');
  await expect(page.getByText('5 sample cards now', { exact: false })).toBeVisible();
  // The build-time version (D-032): "v1.N", read as "Version v1.N".
  await expect(page.getByTestId('app-version')).toHaveText(/^Version v1\.\d+$/);
  await expectNoViolations(page, 'landing');

  await page
    .getByRole('region', { name: 'Your practice' })
    .getByRole('button', { name: 'Start' })
    .click();
  await expect(page).toHaveURL(/\/practice$/);
  await expectNoViolations(page, 'practice (front)');
  await page
    .getByRole('button', { name: 'I don’t know Show in next round', exact: true })
    .last()
    .click();
  // The back with the term's chip (D-162), once the term has flown into it.
  await expect(page.getByTestId('term-chip')).toBeVisible();
  await expect(page.locator('.flip-card__term-ghost')).toHaveCount(0);
  await expectNoViolations(page, 'practice (revealed)');

  await page.goto('/privacy');
  await expectNoViolations(page, 'privacy');
  // Licenses: an app page showing the build's licences file (D-160).
  await page.goto('/licenses');
  await expect(page.getByText('third-party licenses').first()).toBeVisible();
  await expectNoViolations(page, 'licenses');
  expect(csp).toEqual([]);
});

test('signed-in and admin pages: no accessibility violations', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(90_000); // 16 pages, each checked with axe: about 27 s on a quiet machine
  await session(page, baseURL!, 'admin', `a11y-${testInfo.project.name}`);
  const terms = (await (await page.request.get('/api/admin/terms')).json()) as {
    terms: { termId: string }[];
  };
  for (const [path, ready] of [
    ['/known', 'My known terms'],
    ['/saved', 'My saved cards'],
    ['/account', 'Account'],
    ['/admin', 'Dashboard'],
    ['/admin/terms', 'Terms'],
    ['/admin/terms/new', 'New term'],
    [`/admin/terms/${terms.terms[0]!.termId}`, 'Preview as learner'],
    ['/admin/trash', 'Trash'],
    ['/admin/topics', 'Topics'],
    ['/admin/languages', 'Languages'],
    ['/admin/users', 'Users'],
    ['/admin/settings', 'Settings'],
    ['/admin/import', 'CSV import'],
    ['/admin/audit', 'Audit log'],
    ['/admin/storage', 'Storage'],
    ['/admin/secrets', 'Secrets'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: ready, exact: true })).toBeVisible();
    await expectNoViolations(page, path);
  }
});

test('the practice works with the keyboard only', async ({ page }) => {
  await page.goto('/');
  const start = page
    .getByRole('region', { name: 'Your practice' })
    .getByRole('button', { name: 'Start' });
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/practice$/);
  const progress = page.getByTestId('progress');
  await expect(progress).toHaveText(/Card 1\/\d+ · 0 known/);
  await page.keyboard.press('h'); // Hints
  await expect(page.getByTestId('front-hints')).toBeVisible();
  await page.keyboard.press('f'); // Flip
  await expect(page.getByTestId('flip-card')).toHaveAttribute('data-side', 'back');
  await page.keyboard.press('a'); // Know (a guest's: the orange one, D-042)
  await expect(progress).toHaveText(/Card 2\/\d+ · 1 known/);
  await page.keyboard.press('d'); // Don't know → revealed, Next focused
  await expect(page.getByRole('button', { name: 'Next', exact: true }).last()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(progress).toHaveText(/Card 3\/\d+/);
  await page.keyboard.press('Escape'); // Home: asks first (D-072)
  await expect(page.getByRole('dialog', { name: 'Back to Home?' })).toBeVisible();
  // Like Home, it most likely means it: Yes is the default, so Enter picks it (D-173).
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Yes' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/$/);
});

test('pages and the API carry the security headers; robots.txt keeps the app out of search', async ({
  request,
}) => {
  const page = await request.get('/');
  const csp = page.headers()['content-security-policy'] ?? '';
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain('https://challenges.cloudflare.com');
  expect(page.headers()['x-content-type-options']).toBe('nosniff');
  expect(page.headers()['x-frame-options']).toBe('DENY');

  const health = await request.get('/api/health');
  expect(health.headers()['x-robots-tag']).toBe('noindex, nofollow');
  expect(health.headers()['cache-control']).toBe('no-store');

  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /api/');
  expect(robots).toContain('Disallow: /admin');
});
