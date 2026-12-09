import { defineConfig, devices } from '@playwright/test';
import { e2ePort, repoRoot } from './scripts/e2e-port.mjs';

// Each copy of the repo (main folder, worktrees a, b, …) gets its own port; see scripts/e2e-port.mjs.
const PORT = e2ePort(repoRoot);

// E2E on mobile (390×844) and desktop (1280×800) viewports, against `wrangler dev` with synthetic
// data only (PRD §17).
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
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
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
