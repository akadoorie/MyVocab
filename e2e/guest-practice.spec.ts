import { expect, test, type Page } from './fixtures';
import { swipe } from './touch';

// Guest journey (PRD §17 E2E). Runs against synthetic seed/sample.csv data only.

const progress = (page: Page) => page.getByTestId('progress');
const card = (page: Page) => page.getByTestId('flip-card');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).last();

test('a guest starts with the defaults and plays a practice to the summary', async ({ page }) => {
  await page.goto('/');

  // Defaults: EN → HE, the Sample set (D-038), amount locked at 5, all "default".
  const startCard = page.getByRole('region', { name: 'Your practice' });
  await expect(startCard.getByLabel('Direction', { exact: true })).toHaveValue('en:he');
  await expect(startCard.getByLabel('Topic', { exact: true })).toHaveValue('sample');
  // The locked entries are drawn grey in the open list, "Sample set" stays bright (D-041):
  // "All topics" and a topic under the separator line, all top-level, disabled and unselectable
  // (Chrome ignores the colour of disabled options inside an optgroup; D-062 line).
  const colors = await startCard.getByLabel('Topic', { exact: true }).evaluate((el) => {
    const opts = [...(el as HTMLSelectElement).options];
    const color = (o: HTMLOptionElement | undefined) => (o ? getComputedStyle(o).color : '');
    const inGroup = opts.find((o) => o.textContent?.startsWith('Home')); // "Home [n]" (D-064)
    return {
      sample: color(opts.find((o) => !o.disabled)),
      allTopics: color(opts.find((o) => o.disabled && o.parentElement === el)),
      topic: color(inGroup),
      topicDisabled: inGroup?.disabled,
      enabled: opts.filter((o) => !o.disabled).length,
    };
  });
  // Above the line (D-063): "Sample set" in the accent colour, the locked "All topics" grey.
  expect(colors).toEqual({
    sample: 'rgb(155, 130, 255)',
    allTopics: 'rgb(133, 122, 174)',
    topic: 'rgb(106, 98, 144)',
    topicDisabled: true,
    enabled: 1,
  });
  await expect(startCard.getByText('5 sample cards now', { exact: false })).toBeVisible();

  // The example card above the settings turns when tapped, and back.
  const demo = page.getByTestId('demo-card');
  await demo.click();
  await expect(demo).toHaveAttribute('data-side', 'back');
  await demo.click();
  await expect(demo).toHaveAttribute('data-side', 'front');

  // The sign-in message appears once automatically, and again when tapping the locked amount.
  // "Sign-in" is a link at the start (D-043). It covers the field itself, on phones too (D-044,
  // D-070).
  const toast = startCard.locator('.amount-tip');
  await expect(toast).toHaveText('Sign-in to change');
  await expect(toast.getByRole('button', { name: 'Sign-in' })).toBeVisible();
  await startCard.getByRole('button', { name: /Cards per practice: 5/ }).click();
  await expect(toast).toBeVisible();

  // Start without changing anything (invisible Turnstile with Cloudflare's test keys).
  await startCard.getByRole('button', { name: 'Start' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');

  // Hints sit on the front under a live cover (D-047): a tap reveals, another covers. (A card
  // without hints or synonyms has no cover; the admin preview test always has one.)
  const cover = page.getByRole('button', { name: 'Tap to see hints', exact: true });
  if (await cover.count()) {
    await cover.click();
    await expect(page.getByTestId('front-hints')).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-side', 'front'); // revealing doesn't flip
    // A tap on the revealed hints covers them again (D-078).
    await page.waitForTimeout(400); // not "right after scrolling"
    await page.locator('.flip-card__front .hints-area__scroll').click();
    await expect(page.getByTestId('front-hints')).toHaveCount(0);
    await button(page, 'Tap to see hints').click();
    await expect(page.getByTestId('front-hints')).toBeVisible();
  }
  // Only the Flip button turns the card; a tap on the card does nothing (D-047).
  await card(page).click({ position: { x: 20, y: 20 } });
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  await button(page, 'Flip').click();
  await expect(card(page)).toHaveAttribute('data-side', 'back');
  await expect(page.getByTestId('back-hints')).toBeVisible();
  // The term is on the back too, small, in a chip it flies to as the card turns (D-162); the line
  // sits at the same height on both faces, at 54% of the card (D-095, D-162).
  const term = (await page.getByTestId('front-text').textContent()) ?? '';
  await expect(page.getByTestId('term-chip')).toHaveText(term);
  await expect(page.locator('.flip-card__term-ghost')).toHaveCount(0); // landed
  const line = () =>
    page.evaluate(() => {
      const at = (side: string) =>
        (document.querySelector(`.flip-card__${side} .flip-card__hints`) as HTMLElement).offsetTop;
      const height = (document.querySelector('.flip-card__front') as HTMLElement).offsetHeight;
      return { front: at('front'), back: at('back'), share: at('front') / height };
    });
  const onBack = await line();
  expect(onBack.back).toBe(onBack.front);
  expect(onBack.share).toBeGreaterThan(0.5);
  expect(onBack.share).toBeLessThan(0.6);
  await button(page, 'Flip').click();
  await expect(page.locator('.flip-card__term-ghost')).toHaveCount(0);
  expect(await line()).toEqual(onBack); // turning back moves nothing
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  await button(page, 'Flip').click();
  await expect(card(page)).toHaveAttribute('data-side', 'back');
  await button(page, 'Flip').click();
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  await button(page, 'Flip').click();
  await expect(card(page)).toHaveAttribute('data-side', 'back');

  // Know from the back side → next card, front side up. A guest's Know is the orange one; the
  // green "Don't show again" is locked (D-042).
  // The locked green button explains itself when tapped, and marks nothing (D-043).
  const locked = button(page, 'I know Never show again (sign-in to enable)');
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  // Playwright won't click an aria-disabled button (a person can), and on phones the earlier
  // toast may still cover it: send the click to the button itself.
  await locked.dispatchEvent('click');
  // "Sign-in required" covers the locked button for a second, then goes (D-043).
  await expect(page.locator('.locked-tip')).toHaveText('Sign-in required');
  await expect(page.locator('.locked-tip')).toHaveCount(0, { timeout: 3000 });
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');
  await button(page, 'I know Show in future').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 2/5 · 1 known');
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  // Back shows that card again (front up, with its answer); Don't know changes the answer.
  await button(page, 'Back').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 1 known');
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  await expect(page.getByTestId('answer-chip')).toHaveText(/Clicked: I know/);
  await button(page, 'I don’t know Show in next round').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');
  await button(page, 'Next').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 2/5 · 0 known');

  // Don't know → auto-flip → red turns off, the Know stays on to change one's mind (D-109),
  // and Next pumps.
  await button(page, 'I don’t know Show in next round').click();
  await expect(card(page)).toHaveAttribute('data-side', 'back');
  await expect(button(page, 'I know Show in future')).toBeEnabled();
  await expect(button(page, 'I don’t know Show in next round')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toHaveClass(/is-urgent/);
  await button(page, 'Next').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 3/5 · 0 known');

  // A refresh resumes the same practice.
  await page.reload();
  await expect(progress(page)).toHaveText('Round 1 · Card 3/5 · 0 known');

  // Don't know with the back already up: it was read, so the next card comes at once (D-228).
  await button(page, 'Flip').click();
  await expect(card(page)).toHaveAttribute('data-side', 'back');
  await button(page, 'I don’t know Show in next round').click();
  await expect(progress(page)).toHaveText('Round 1 · Card 4/5 · 0 known');
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).not.toHaveClass(
    /is-urgent/,
  );

  // Know everything else; continue through round breaks until the summary.
  for (let i = 0; i < 20; i++) {
    if (await page.getByRole('heading', { name: 'Practice completed' }).isVisible()) break;
    const cont = page.getByRole('button', { name: 'Continue' });
    if (await cont.isVisible()) await cont.click();
    else await button(page, 'I know Show in future').click();
  }
  await expect(page.getByRole('heading', { name: 'Practice completed' })).toBeVisible();
  await expect(page.getByText('Sign-in to skip terms that no longer need to repeat')).toBeVisible();

  // New practice starts the next practice right away, with the same choices (FR-L32).
  await page.getByRole('button', { name: 'New practice' }).click();
  await expect(progress(page)).toHaveText(/^Round 1 · Card 1\/\d+ · 0 known$/);
  await expect(page).toHaveURL(/\/practice$/);
});

test('on touch, swipe left is Next and swipe right is Back', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Your practice' })
    .getByRole('button', { name: 'Start' })
    .click();
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');
  // Not answered yet: swiping left doesn't move on. The right edge lit up during the pull, and
  // letting go shakes the card and nudges the buttons that are on, as a press on Next would (D-168).
  await swipe(page, -160);
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');
  await expect(page.locator('.swipe-edge--right')).toHaveCount(1);
  await expect(button(page, 'I know Show in future')).toHaveClass(/is-framed/);
  await button(page, 'I don’t know Show in next round').click();
  await swipe(page, -160);
  await expect(progress(page)).toHaveText('Round 1 · Card 2/5 · 0 known');
  await expect(card(page)).toHaveAttribute('data-side', 'front');
  // A short swipe springs back; a full one goes back, front side up.
  await swipe(page, 20);
  await expect(progress(page)).toHaveText('Round 1 · Card 2/5 · 0 known');
  await swipe(page, 160);
  await expect(progress(page)).toHaveText('Round 1 · Card 1/5 · 0 known');
  await expect(card(page)).toHaveAttribute('data-side', 'front');
});

/**
 * The knock's own tests are slow (a fake clock across minutes) and their timing is fragile on a busy
 * machine, so they run only when asked: E2E_KNOCK=1 pnpm e2e. The knock's unit tests
 * (GlassKnock.test.tsx, useIdle) still run every time; a break in the knock that only a browser
 * shows is caught only by an E2E_KNOCK run.
 */
const knockTest = process.env.E2E_KNOCK === '1' ? test : test.skip;

test('Home asks first, then ends the practice and returns home (no Stop, D-072)', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Your practice' })
    .getByRole('button', { name: 'Start' })
    .click();
  await expect(page).toHaveURL(/\/practice$/);
  // The practice catches Back once it shows: pressed while the address alone has changed, Back
  // went Home (on a busy machine the card came later).
  await expect(page.getByTestId('flip-card')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  // A Back (the iPhone's edge swipe, Android's Back, the browser's) asks the same; No stays (D-172).
  await page.goBack();
  await page.getByRole('dialog').getByRole('button', { name: 'No' }).click();
  await expect(page).toHaveURL(/\/practice$/);
  await expect(page.getByTestId('flip-card')).toBeVisible();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Yes' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/practice');
  await expect(page).toHaveURL(/\/$/); // nothing to resume
});

knockTest(
  'an idle practice knocks every 2 minutes and goes Home after 60, with no message (D-138)',
  async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await page
      .getByRole('region', { name: 'Your practice' })
      .getByRole('button', { name: 'Start' })
      .click();
    await expect(page).toHaveURL(/\/practice$/);
    const knock = page.getByTestId('glass-knock');
    await page.clock.fastForward('02:01');
    await expect(knock).toBeAttached();
    await page.clock.fastForward('00:03'); // the knock plays for about 2 s
    await expect(knock).toHaveCount(0);
    await page.clock.fastForward('02:00');
    await expect(knock).toBeAttached(); // again, 4 minutes in
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.clock.fastForward('56:00');
    await expect(page).toHaveURL(/\/$/);
  },
);

knockTest(
  'the knock tilts the card and settles; the card does not slide out and back after it (D-225)',
  async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    await page
      .getByRole('region', { name: 'Your practice' })
      .getByRole('button', { name: 'Start' })
      .click();
    await expect(page.getByTestId('flip-card')).toBeVisible();
    await page.waitForTimeout(800); // the card's slide-in is over
    // Every animation that starts from now on, with the box it runs on.
    await page.evaluate(() => {
      const w = window as unknown as { starts: string[] };
      w.starts = [];
      document.addEventListener('animationstart', (e) => {
        const el = e.target as HTMLElement;
        const box = el.classList.contains('card-enter') ? 'card' : (el.dataset.testid ?? '');
        w.starts.push(`${box}:${e.animationName}`);
      });
    });
    const starts = () => page.evaluate(() => (window as unknown as { starts: string[] }).starts);
    await page.clock.fastForward('02:01');
    await expect(page.getByTestId('glass-knock')).toBeAttached();
    // The tilt starts once the taps are over; the test waits until the browser has drawn it (a fixed
    // 200 ms was too short on a busy machine), then lets it end.
    await page.clock.fastForward(1100);
    await expect.poll(starts).toContain('knock-box:knock-tilt');
    await page.clock.fastForward(900);
    await expect(page.getByTestId('glass-knock')).toHaveCount(0);
    await page.waitForTimeout(300);
    const seen = await starts();
    expect(seen).toContain('knock-box:knock-tilt');
    expect(seen.filter((s) => s.startsWith('card:'))).toEqual([]);
  },
);

test('the logo asks which version is live and stays on the page; the house goes Home (D-163, D-238)', async ({
  page,
}) => {
  await page.goto('/privacy');
  await expect(page.getByRole('banner').getByRole('button', { name: /Google/ })).toBeVisible();
  const asked = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/version');
  await page.getByRole('link', { name: 'FlipGloss' }).click();
  await asked;
  // Locally no version is deployed, so nothing reloads.
  await expect(page).toHaveURL(/\/privacy$/);
  await page.getByRole('banner').getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('region', { name: 'Your practice' })).toBeVisible();
});

test('two meanings: a box per meaning in the hints, each gloss paired with its translation (D-227)', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Your practice' })
    .getByRole('button', { name: 'Start' })
    .click();
  // The Sample set's five cards all come up in round 1; go to sample-word-2 (two meanings).
  const front = page.getByTestId('front-text');
  await expect(front).toBeVisible();
  // On the way through all five: the back's label column, in pixels, where the text isn't shrunk.
  const columns: number[] = [];
  for (let n = 1; n <= 5; n++) {
    await expect(progress(page)).toContainText(`Card ${n}/5`);
    await page.waitForTimeout(300); // the fit is over
    const width = await page.evaluate(() => {
      const top = document.querySelector<HTMLElement>('.flip-card__back .flip-card__top')!;
      if (top.style.getPropertyValue('--fit') !== '1') return null;
      const backText = top.querySelector('.flip-card__back-text')!;
      return parseFloat(getComputedStyle(backText).gridTemplateColumns);
    });
    if (width !== null) columns.push(width);
    if (n === 5) break;
    await page.keyboard.press('d');
    await page.keyboard.press('ArrowRight');
  }
  // One width on every card of the language, whatever its labels (D-230).
  expect(columns.length).toBeGreaterThanOrEqual(4);
  expect(Math.max(...columns) - Math.min(...columns)).toBeLessThan(0.5);
  for (let n = 5; n > 1 && (await front.textContent())?.trim() !== 'sample-word-2'; n--) {
    await page.keyboard.press('ArrowLeft');
    await expect(progress(page)).toContainText(`Card ${n - 1}/5`);
  }
  await expect(front).toHaveText('sample-word-2');

  // Front: one tinted box per meaning. Meaning 1 has a synonym, so every box has its Synonyms
  // line ("–" for meaning 2, which has none), a size below the hint sentences.
  await page.keyboard.press('h');
  const boxes = page.getByTestId('front-hints').getByTestId('meaning-extras');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0)).toContainText(/^1\s*Synonyms: sample-synonym-2/);
  await expect(boxes.nth(1)).toContainText(/^2\s*Synonyms: –/);
  const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
  const synonymsPx = await boxes.nth(0).getByTestId('card-synonyms').evaluate(size);
  const hintPx = await boxes.nth(0).locator('li').first().evaluate(size);
  expect(synonymsPx).toBeLessThan(hintPx);
  await expectScrollOnlyWhenNeeded(page, 'front');

  // Back: each gloss sits close under its translation, the next meaning further down; it is
  // smaller (not under 13px) and starts on the translation's line. The number badge is in the label
  // column, beside the label, and clear of the back text (D-230).
  await page.keyboard.press('f');
  await expect(card(page)).toHaveAttribute('data-side', 'back');
  await page.waitForTimeout(1200); // the turn and the fit are over
  const m = await page.evaluate(() => {
    const cells = (i: number) =>
      [...document.querySelectorAll(`[data-testid="back-meaning-${i}"] p[lang]`)] as HTMLElement[];
    const [tr1, gl1] = cells(1);
    const [tr2] = cells(2);
    const box = (el: HTMLElement) => el.getBoundingClientRect();
    // Where the words start: the right edge of the last text run (Hebrew, right to left).
    const textStart = (el: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(el.lastChild!);
      return range.getBoundingClientRect().right;
    };
    const label = tr1!.previousElementSibling as HTMLElement;
    const badge = [...label.querySelectorAll('span')].find((el) => el.textContent === '1')!;
    return {
      // Hebrew: the label column is on the right.
      badgeGap: badge.getBoundingClientRect().left - box(tr1!).right,
      badgeBeside: Math.abs(
        badge.getBoundingClientRect().top - label.querySelector('bdi')!.getBoundingClientRect().top,
      ),
      pairGap: box(gl1!).top - box(tr1!).bottom,
      nextGap: box(tr2!).top - box(gl1!).bottom,
      trPx: parseFloat(getComputedStyle(tr1!).fontSize),
      glPx: parseFloat(getComputedStyle(gl1!).fontSize),
      shift: Math.abs(textStart(tr1!) - textStart(gl1!)),
    };
  });
  expect(m.nextGap - m.pairGap).toBeGreaterThan(8);
  expect(m.glPx).toBeLessThan(m.trPx * 0.75);
  expect(m.glPx).toBeGreaterThanOrEqual(13);
  expect(m.shift).toBeLessThan(1);
  expect(m.badgeGap).toBeGreaterThan(5);
  expect(m.badgeBeside).toBeLessThan(6);
  await expectScrollOnlyWhenNeeded(page, 'back');
});

/**
 * The hints scroll only when they don't fit or some words are behind Flip (D-231): tried with the
 * open card's last hint at several lengths, then short again. Scrolled to the end, every word
 * is clear of Flip. While they scroll, the area's own bar is there (the test browser's scrollbar
 * hides itself, like a phone's), above Flip, and reaches its end with the hints (D-232).
 */
async function expectScrollOnlyWhenNeeded(page: Page, side: 'front' | 'back') {
  const seen: boolean[] = [];
  for (const words of [0, 4, 12, 25, 45, 80, 150, 0]) {
    const at = await page.evaluate(
      async ([face, count]) => {
        const root = document.querySelector(`.flip-card__${face}`)!;
        const scroll = root.querySelector<HTMLElement>('.hints-area__scroll')!;
        const last = [...scroll.querySelectorAll<HTMLElement>('[data-testid="meaning-extras"]')].at(
          -1,
        )!;
        let extra = last.querySelector<HTMLElement>('[data-e2e-extra]');
        if (!extra) {
          extra = document.createElement('p');
          extra.dataset.e2eExtra = '';
          last.lastElementChild!.append(extra);
        }
        extra.textContent = 'sample '.repeat(count);
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const flip = root.querySelector('.flip-card__flip')!.getBoundingClientRect();
        const clear = () => {
          const words = document.createRange();
          words.selectNodeContents(last.querySelector('[data-e2e-extra]')!);
          return [...words.getClientRects()].every(
            (r) => r.bottom <= flip.top || r.right <= flip.left,
          );
        };
        scroll.scrollTop = 0;
        const clearAtTop = clear();
        const scrolls = scroll.scrollHeight > scroll.clientHeight;
        scroll.scrollTop = scroll.scrollHeight;
        const clearAtEnd = clear();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const track = root.querySelector('.hints-area__bar')!.getBoundingClientRect();
        const thumb = root.querySelector('.hints-area__bar > span')!.getBoundingClientRect();
        const bar = {
          shown: track.height > 0,
          clear: track.bottom <= flip.top || track.right <= flip.left,
          gapAtEnd: Math.abs(track.bottom - thumb.bottom),
        };
        scroll.scrollTop = 0;
        return { clearAtTop, clearAtEnd, scrolls, bar };
      },
      [side, words] as const,
    );
    expect(at.clearAtEnd).toBe(true);
    if (!at.clearAtTop) expect(at.scrolls).toBe(true);
    expect(at.bar.shown).toBe(at.scrolls);
    if (at.scrolls) {
      expect(at.bar.clear).toBe(true);
      expect(at.bar.gapAtEnd).toBeLessThan(1.5);
    }
    seen.push(at.scrolls);
  }
  expect(seen.at(-2)).toBe(true);
  expect(seen.at(-1)).toBe(seen[0]); // short again: as it was
}

test('after an answer, everything in the top row stays on the card, also on a narrow phone (D-253)', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); // measured while nothing moves
  const { width: full, height } = page.viewportSize()!;
  for (const lang of ['en', 'he']) {
    await page.goto('/');
    await page.evaluate((l) => {
      sessionStorage.clear();
      localStorage.setItem('myvocab.locale', l);
    }, lang);
    await page.goto('/');
    await page.locator('.btn3d--lg').first().click();
    await expect(page.getByTestId('flip-card')).toBeVisible();
    await page.getByRole('button', { name: lang === 'en' ? /^I don’t know/ : /^לא ידעתי/ }).click();
    const back = page.locator('.flip-card__back');
    await expect(back.locator('.answer-chip')).toBeVisible();
    for (const width of [full, 360]) {
      await page.setViewportSize({ width, height });
      // How far the row's parts reach past the card's edge, in pixels.
      const past = () =>
        back.evaluate((face) => {
          const card = face.getBoundingClientRect();
          const parts = face.querySelectorAll('.flip-card__row :is(.chip, .listen, .bookmark)');
          return Math.max(
            ...[...parts].flatMap((e) => {
              const r = e.getBoundingClientRect();
              return [r.right - card.right, card.left - r.left];
            }),
          );
        });
      await expect.poll(past, `${lang} at ${width}px`).toBeLessThan(0);
    }
    await page.setViewportSize({ width: full, height });
  }
});
