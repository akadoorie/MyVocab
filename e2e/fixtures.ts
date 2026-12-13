import { expect, test as base } from '@playwright/test';

export * from '@playwright/test';

/**
 * Every spec's `test`: fails with a clear message when the app's limit on new practices refused
 * one. Otherwise it looks as if Start did nothing, in whichever test came next (CI, 2026-12-09).
 */
/**
 * A stand-in for Cloudflare's Turnstile script, served at its real address (so the page's CSP is
 * still tested): it hands over Cloudflare's dummy token at once, which the server's always-pass
 * test secret accepts. The real widget loads and runs over the internet and sometimes took more
 * than 5 s, so a guest's Start seemed to do nothing (2026-12-13). The live app is unchanged.
 */
const FAKE_TURNSTILE = `
  (() => {
    let n = 0;
    const widgets = new Map();
    window.turnstile = {
      render(el, opts) { const id = 'fake-' + ++n; widgets.set(id, { el, opts }); return id; },
      execute(el) {
        for (const w of widgets.values())
          if (w.el === el) setTimeout(() => w.opts.callback('XXXX.DUMMY.TOKEN.XXXX'), 50);
      },
      reset() {},
      remove(id) { widgets.delete(id); },
    };
  })();`;

export const test = base.extend<{ noRefusedPractice: void; fakeTurnstile: void }>({
  fakeTurnstile: [
    async ({ context }, use) => {
      await context.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', (route) =>
        route.fulfill({ contentType: 'text/javascript', body: FAKE_TURNSTILE }),
      );
      await use();
    },
    { auto: true },
  ],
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
