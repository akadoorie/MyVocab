import { defineConfig, devices } from '@playwright/test';
import { e2ePort, repoRoot } from './scripts/e2e-port.mjs';

// Each copy of the repo (main folder, worktrees a, b, …) gets its own port; see scripts/e2e-port.mjs.
const PORT = e2ePort(repoRoot);

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
const mobile = {
  ...devices['Desktop Chrome'],
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
// admin.spec.ts changes what every page shows (a direction turned off, terms counted before and
// after one is added), so it runs alone, after the rest: desktop, then mobile.
const ADMIN = /admin\.spec\.ts/;

// E2E on mobile (390×844) and desktop (1280×800) viewports, against `wrangler dev` with synthetic
// data only (PRD §17). Two spec files run at a time (one per worker), each with its own accounts.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS) || 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // The UI is Hebrew by default (D-080); these journeys are written in English, so they start
    // with English chosen. e2e/hebrew.spec.ts clears this to test the default.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: `http://localhost:${PORT}`,
          localStorage: [{ name: 'myvocab.locale', value: 'en' }],
        },
      ],
    },
  },
  projects: [
    { name: 'desktop', use: desktop, testIgnore: ADMIN },
    { name: 'mobile', use: mobile, testIgnore: ADMIN },
    { name: 'desktop-admin', use: desktop, testMatch: ADMIN, dependencies: ['desktop', 'mobile'] },
    { name: 'mobile-admin', use: mobile, testMatch: ADMIN, dependencies: ['desktop-admin'] },
  ],
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `http://localhost:${PORT}/api/health`,
    // Always a fresh server with a fresh database, locally too: a run never tests whatever already
    // answers on the port (a half-stopped earlier server, or another copy's). A busy port stops the
    // run with Playwright's "already used" error. E2E_REUSE=1 opts in to reusing a running server.
    reuseExistingServer: process.env.E2E_REUSE === '1',
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
