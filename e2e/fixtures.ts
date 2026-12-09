import { expect, test as base } from '@playwright/test';

export * from '@playwright/test';

/**
 * Every spec's `test`: fails with a clear message when the app's limit on new practices refused
 * one. Otherwise it looks as if Start did nothing, in whichever test came next (CI, 2026-12-09).
 */
export const test = base.extend<{ noRefusedPractice: void }>({
  noRefusedPractice: [
    async ({ context }, use) => {
      const refused: string[] = [];
      context.on('response', (res) => {
        if (res.status() === 429 && new URL(res.url()).pathname === '/api/practices')
          refused.push(res.url());
      });
      await use();
      expect(
        refused,
        'a new practice was refused (429): too many were started in a minute; see RL_PRACTICES in scripts/e2e-server.mjs',
      ).toEqual([]);
    },
    { auto: true },
  ],
});
