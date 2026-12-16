import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { activateLocale } from '../../strings';
import { makeCard, META } from '../../test/fixtures';
import { CardLabelsProvider } from './card-labels';
import type { CardView } from './card-view';
import { FlipCard } from './FlipCard';

/** Each language's card labels, as the home data gives them (D-229). */
const Labels = ({ children }: { children: ReactNode }) => (
  <CardLabelsProvider languages={META.languages}>{children}</CardLabelsProvider>
);
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: Labels });

const face = (side: 'front' | 'back') =>
  document.querySelector(`.flip-card__${side}`) as HTMLElement;

// Synthetic content only.
const back = (over: Partial<CardView['back']>): CardView['back'] => ({
  kind: 'translation',
  meanings: [{ translations: ['מילה'], gloss: null }],
  literal: [],
  literalSameAsTranslation: false,
  ...over,
});

describe('FlipCard', () => {
  it('shows the term on the front with its direction label, and hides hints until Hints', () => {
    render(<FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />);
    // Just the direction (D-046), on both faces in the same row (D-091).
    for (const side of ['front', 'back'] as const) {
      const label = face(side).querySelector('.chip')!;
      expect(label).toHaveTextContent(/^EN → HE$/);
      // The side's own language is the bright one (D-252).
      expect(label.querySelector('.text-text')).toHaveTextContent(side === 'front' ? 'EN' : 'HE');
    }
    expect(screen.queryByTestId('front-hints')).not.toBeInTheDocument();
    expect(face('front')).toHaveAttribute('aria-hidden', 'false');
    expect(face('back')).toHaveAttribute('aria-hidden', 'true');
    expect(face('back')).toHaveAttribute('inert');
  });

  it('cuts the corner at the top right on the front, so at the top left on the back (D-252)', () => {
    render(<FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />);
    const cut = (side: 'front' | 'back') =>
      face(side).querySelector('[data-card-cut]')!.getAttribute('data-card-cut');
    expect(cut('front')).toBe('right');
    expect(cut('back')).toBe('left');
  });

  it('labels the answer chip in the active language (D-080)', () => {
    activateLocale('he');
    render(
      <FlipCard
        card={makeCard(1)}
        side="front"
        hintsShown={false}
        onFlip={vi.fn()}
        answer="dontKnow"
      />,
    );
    expect(screen.getByTestId('answer-chip')).toHaveTextContent('נבחר: לא ידעתי');
    activateLocale('en');
  });

  it('shows hints and synonyms on the front after Hints', () => {
    render(
      <FlipCard
        card={makeCard(1, { extras: [{ hints: ['Hint for sample 1.'], synonyms: ['a', 'b'] }] })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    const hints = screen.getByTestId('front-hints');
    expect(hints).toHaveTextContent('Hint for sample 1.');
    expect(hints).toHaveTextContent('Synonyms: a, b');
  });

  it("the hints area's labels are in the term's language, whatever the app's language (D-229)", () => {
    // An English term in the Hebrew app: "Synonyms", in the term's direction.
    activateLocale('he');
    const view = render(
      <FlipCard
        card={makeCard(1, { extras: [{ hints: ['Hint for sample 1.'], synonyms: ['a', 'b'] }] })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    let line = screen.getAllByTestId('card-synonyms')[0]!;
    expect(line).toHaveTextContent('Synonyms: a, b');
    expect(line.closest('[dir]')).toHaveAttribute('dir', 'ltr');
    activateLocale('en');

    // A Hebrew term in the English app: its labels in Hebrew, right to left.
    const hebrew = {
      langSource: 'he',
      langTarget: 'en',
      sourceDir: 'rtl',
      targetDir: 'ltr',
    } as const;
    view.rerender(
      <FlipCard
        card={makeCard(2, {
          direction: hebrew,
          extras: [{ hints: ['רמז.'], synonyms: ['א', 'ב'] }],
        })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    line = screen.getAllByTestId('card-synonyms')[0]!;
    expect(line).toHaveTextContent('מילים נרדפות: א, ב');
    expect(line.closest('[dir]')).toHaveAttribute('dir', 'rtl');
    expect(line.closest('[lang]')).toHaveAttribute('lang', 'he');

    view.rerender(
      <FlipCard
        card={makeCard(3, { direction: hebrew, extras: [{ hints: [], synonyms: [] }] })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    const none = within(screen.getByTestId('back-hints')).getByText('אין רמז לכרטיסיה הזו');
    expect(none).toHaveAttribute('dir', 'rtl');
    // The back's labels are in the back's language: English here.
    expect(face('back')).toHaveTextContent('Trans.');
  });

  it('a language without its own labels shows the English ones (D-229)', () => {
    rtlRender(
      <CardLabelsProvider
        languages={[...META.languages, { code: 'ar', labels: { synonyms: 'مرادفات' } }]}
      >
        <FlipCard
          card={makeCard(1, {
            direction: { langSource: 'ar', langTarget: 'he', sourceDir: 'rtl', targetDir: 'rtl' },
            extras: [{ hints: ['تلميح.'], synonyms: ['أ'] }],
          })}
          side="back"
          hintsShown={false}
          onFlip={vi.fn()}
        />
      </CardLabelsProvider>,
    );
    expect(screen.getByTestId('back-hints')).toHaveTextContent('مرادفات: أ');
    expect(screen.getByTestId('back-hints')).not.toHaveTextContent('Synonyms');
    expect(face('back')).toHaveTextContent('תרגום');
  });

  it('always shows hints on the back, or "Hint is not available"', () => {
    const { rerender } = render(
      <FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />,
    );
    expect(screen.getByTestId('back-hints')).toHaveTextContent('Hint for sample 1.');
    rerender(
      <FlipCard
        card={makeCard(2, { extras: [{ hints: [], synonyms: [] }] })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(screen.getByTestId('back-hints')).toHaveTextContent('Hint is not available');
  });

  it('renders each face in its language and direction', () => {
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(screen.getByTestId('front-text')).toHaveAttribute('lang', 'en');
    const backFace = face('back').querySelector('.flip-card__top') as HTMLElement;
    expect(backFace).toHaveAttribute('lang', 'he');
    expect(backFace).toHaveAttribute('dir', 'rtl');
  });

  it('hints: **word** is bold, without the marks; other text stays plain (D-143)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          extras: [{ hints: ['I see him **once in a blue moon**.'], synonyms: [] }],
        })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    const front = face('front');
    const bold = within(front).getByText('once in a blue moon');
    expect(bold.tagName).toBe('STRONG');
    expect(front.textContent).toContain('I see him once in a blue moon.');
    expect(front.textContent).not.toContain('**');
  });

  it('hints: the term is bold where it appears, without marks (D-175)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          front: { text: 'cost an arm and a leg' },
          extras: [{ hints: ['That car costs an arm and a leg.', 'Too pricey.'], synonyms: [] }],
        })}
        side="back"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    const back = face('back');
    expect(within(back).getByText('costs an arm and a leg').tagName).toBe('STRONG');
    expect(back.querySelectorAll('li strong')).toHaveLength(1);
  });

  it('a translation card: the translations, the gloss under them, then Literally (muted)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          back: back({
            meanings: [{ translations: ['מילה-א', 'מילה-ב'], gloss: 'פירוש' }],
            literal: ['מילולי'],
          }),
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    const backFace = face('back');
    expect(within(backFace).getByText('מילה-א, מילה-ב')).toBeVisible();
    // The labels are in the back's language (D-097): Hebrew here.
    expect(within(backFace).getByText('תרגום')).toBeVisible();
    expect(screen.getByTestId('gloss-1')).toHaveTextContent('פירוש');
    expect(screen.getByTestId('literal')).toHaveTextContent('מילולית');
    expect(screen.getByTestId('literal')).toHaveTextContent('מילולי');
  });

  it('"same as the translation": one label says so, and no literal line (D-133)', () => {
    render(
      <FlipCard
        card={makeCard(1, { back: back({ literalSameAsTranslation: true }) })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(face('back')).toHaveTextContent(/תרגום\s*\+ מילולית/);
    expect(screen.queryByTestId('literal')).not.toBeInTheDocument();
  });

  it('two meanings: round numbers on the back, and a numbered box per meaning in the hints (D-227)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          multipleMeanings: true,
          back: back({
            meanings: [
              { translations: ['תאריך'], gloss: null },
              { translations: [], gloss: 'פרי' },
            ],
          }),
          extras: [
            { hints: ['First hint.'], synonyms: [] },
            { hints: ['Second hint.'], synonyms: ['alt'] },
          ],
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(screen.getByTestId('back-meaning-1')).toHaveTextContent(/^תרגום\s*1\s*תאריך$/);
    // Without a translation, the gloss is the meaning's main line: it carries the number.
    expect(screen.getByTestId('gloss-2')).toHaveTextContent(/^פירוש\s*2\s*פרי$/);
    const boxes = within(screen.getByTestId('back-hints')).getAllByTestId('meaning-extras');
    expect(boxes).toHaveLength(2);
    // Every box has its Synonyms line: "–" (read as "none") when the meaning has none.
    expect(boxes[0]).toHaveTextContent(/^1\s*Synonyms: –none\s*•?\s*First hint\.$/);
    expect(within(boxes[0]!).getByText('none')).toHaveClass('sr-only');
    expect(boxes[1]).toHaveTextContent(/^2\s*Synonyms: alt\s*•?\s*Second hint\.$/);
  });

  it('no meaning has synonyms: no Synonyms lines; an empty meaning\'s box shows "–" (D-227)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          multipleMeanings: true,
          back: back({
            meanings: [
              { translations: ['א'], gloss: null },
              { translations: ['ב'], gloss: null },
            ],
          }),
          extras: [
            { hints: ['Only hint.'], synonyms: [] },
            { hints: [], synonyms: [] },
          ],
        })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    const boxes = within(screen.getByTestId('front-hints')).getAllByTestId('meaning-extras');
    expect(boxes.map((b) => b.textContent)).toEqual(['1•Only hint.', '2–none']);
    expect(screen.queryByTestId('card-synonyms')).not.toBeInTheDocument();
  });

  it('one meaning: no box, and no Synonyms line without synonyms', () => {
    render(
      <FlipCard
        card={makeCard(1, { extras: [{ hints: ['Hint for sample 1.'], synonyms: [] }] })}
        side="front"
        hintsShown
        onFlip={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('meaning-extras')).not.toBeInTheDocument();
    expect(screen.queryByTestId('card-synonyms')).not.toBeInTheDocument();
  });

  it('"+ literal" with a number: the badge follows the first line (D-230)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          multipleMeanings: true,
          back: back({
            meanings: [
              { translations: ['א'], gloss: null },
              { translations: [], gloss: 'פירוש-ב' },
            ],
            literalSameAsTranslation: true,
          }),
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(screen.getByTestId('back-meaning-1')).toHaveTextContent(/^תרגום\s*1\s*\+ מילולית\s*א$/);
  });

  it('the label column: every label of the language sets its width, unseen and unread (D-230)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          back: back({
            meanings: [
              { translations: ['א'], gloss: 'פירוש-א' },
              { translations: ['ב'], gloss: 'פירוש-ב' },
            ],
          }),
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    const sizers = face('back').querySelectorAll('.flip-card__label-sizer');
    expect(sizers).toHaveLength(1);
    expect(sizers[0]).toHaveAttribute('aria-hidden', 'true');
    expect(sizers[0]).toHaveTextContent(/^$/);
    expect([...sizers[0]!.children].map((el) => el.getAttribute('data-label'))).toEqual([
      'תרגום',
      'תרגום\n+ מילולית',
      'פירוש',
      'מילולית',
    ]);
  });

  it('a gloss under a translation is its smaller, muted pair (D-227)', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          back: back({
            meanings: [
              { translations: ['א'], gloss: 'פירוש-א' },
              { translations: ['ב'], gloss: 'פירוש-ב' },
            ],
          }),
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    // jsdom has no layout: the classes stand in (the e2e test measures the real card).
    const cells = (id: string) => screen.getByTestId(id).querySelectorAll('p');
    const [label, text] = cells('gloss-1');
    expect(label).toHaveClass('text-muted');
    expect(label!.className).toContain('-mt-');
    expect(text!.className).not.toMatch(/(^|\s)ps-/); // on the translation's line (D-230)
    expect(screen.getByTestId('gloss-1').className).toContain('font-normal');
    // The second meaning starts further down: its translation line has a top margin.
    const second = screen.getByTestId('back-meaning-2').querySelector('p')!;
    expect(second.className).toMatch(/(^|\s)mt-/);
  });

  it('a gloss card (same language) shows the glosses, labelled in that language', () => {
    render(
      <FlipCard
        card={makeCard(1, {
          direction: { langSource: 'en', langTarget: 'en', sourceDir: 'ltr', targetDir: 'ltr' },
          back: back({
            kind: 'gloss',
            meanings: [{ translations: [], gloss: 'A synthetic gloss' }],
          }),
        })}
        side="back"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(within(face('back')).getByText('Gloss')).toBeVisible();
    expect(screen.getByTestId('gloss-1')).toHaveTextContent('A synthetic gloss');
  });

  it('shows the multiple-meanings badge', () => {
    render(
      <FlipCard
        card={makeCard(5, { multipleMeanings: true })}
        side="front"
        hintsShown={false}
        onFlip={vi.fn()}
      />,
    );
    expect(screen.getByText(/Multiple meanings/)).toBeInTheDocument();
  });

  it('the bookmark: outline, filled when saved, a lock for guests; it says why for 2 s', () => {
    const onPress = vi.fn();
    const { rerender } = render(
      <FlipCard
        card={makeCard(1)}
        side="front"
        hintsShown={false}
        onFlip={vi.fn()}
        bookmark={{ state: 'unsaved', onPress }}
      />,
    );
    const mark = screen.getByTestId('bookmark');
    expect(mark).toHaveAccessibleName('Save this card');
    expect(mark).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(mark);
    expect(onPress).toHaveBeenCalledTimes(1);
    rerender(
      <FlipCard
        card={makeCard(1)}
        side="front"
        hintsShown={false}
        onFlip={vi.fn()}
        bookmark={{ state: 'saved', onPress }}
      />,
    );
    expect(screen.getByTestId('bookmark')).toHaveAttribute('aria-pressed', 'true');
    rerender(
      <FlipCard
        card={makeCard(1)}
        side="front"
        hintsShown={false}
        onFlip={vi.fn()}
        bookmark={{ state: 'guest', onPress, message: 'Sign-in required' }}
      />,
    );
    expect(screen.getByTestId('bookmark')).toHaveAttribute('data-state', 'guest');
    // The bookmark itself stays visible; a small lock sits on its corner.
    expect(screen.getByTestId('bookmark').querySelector('path')).not.toBeNull();
    expect(
      screen.getByTestId('bookmark').querySelector('[data-testid="bookmark-lock"]'),
    ).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Sign-in required');
  });

  it('has a Flip button on both faces (only the visible one is reachable); a card tap does not flip (D-047)', () => {
    const onFlip = vi.fn();
    const { rerender } = render(
      <FlipCard card={makeCard(6)} side="front" hintsShown={false} onFlip={onFlip} />,
    );
    const flipButtons = () => screen.getAllByRole('button', { name: 'Flip' });
    expect(flipButtons()).toHaveLength(1);
    expect(face('front')).toContainElement(flipButtons()[0] as HTMLElement);
    fireEvent.click(flipButtons()[0] as HTMLElement);
    expect(onFlip).toHaveBeenCalledTimes(1);

    rerender(<FlipCard card={makeCard(6)} side="back" hintsShown={false} onFlip={onFlip} />);
    expect(flipButtons()).toHaveLength(1);
    expect(face('back')).toContainElement(flipButtons()[0] as HTMLElement);
    fireEvent.click(flipButtons()[0] as HTMLElement);
    fireEvent.click(screen.getByTestId('flip-card'));
    expect(onFlip).toHaveBeenCalledTimes(2); // the tap on the card did nothing
  });
});

describe('the line at the middle: the upper part shrinks to fit (D-095)', () => {
  /**
   * jsdom has no layout: the upper part is 100px tall and its content `need`px at full size (or
   * what `need` says for it, as it is now).
   */
  function fakeLayout(need: number | ((top: HTMLElement) => number), mainPx = 0) {
    const fit = (el: HTMLElement) => Number(el.style.getPropertyValue('--fit') || 1);
    const isTop = (el: HTMLElement) => el.classList.contains('flip-card__top');
    const spies: { mockRestore: () => void }[] = [
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isTop(this) ? 100 : 0;
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isTop(this) ? (typeof need === 'number' ? need : need(this)) * fit(this) : 0;
      }),
    ];
    const real = window.getComputedStyle;
    spies.push(
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        const style = real(el, pseudo);
        if ((el as HTMLElement).hasAttribute('data-fit-main') && mainPx)
          return { ...style, fontSize: `${mainPx}px` } as CSSStyleDeclaration;
        return style;
      }),
    );
    return () => spies.forEach((s) => s.mockRestore());
  }
  const fitOf = (side: 'front' | 'back') =>
    Number(
      (face(side).querySelector('.flip-card__top') as HTMLElement).style.getPropertyValue('--fit'),
    );

  it('keeps full size when the content fits', () => {
    const restore = fakeLayout(80);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(fitOf('back')).toBe(1);
    expect(fitOf('front')).toBe(1);
    restore();
  });

  it('shrinks to the largest size that fits', () => {
    const restore = fakeLayout(200, 28);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    const fit = fitOf('back');
    expect(fit).toBeLessThanOrEqual(0.505); // 200px × fit must fit in 100px
    expect(fit).toBeGreaterThan(0.48);
    restore();
  });

  it('fits again when its text changes while the card stays (the admin preview, D-155)', async () => {
    // 40px per meaning on the back: one fits in 100px, three don't.
    const restore = fakeLayout(
      (top) => 40 * Math.max(1, top.querySelectorAll('.flip-card__back-text > .contents').length),
    );
    try {
      const one = makeCard(1);
      const { rerender } = render(
        <FlipCard card={one} side="back" hintsShown={false} onFlip={vi.fn()} />,
      );
      expect(fitOf('back')).toBe(1);
      const three: CardView = {
        ...one,
        multipleMeanings: true,
        back: {
          ...one.back,
          meanings: [1, 2, 3].map((n) => ({ translations: [`מילה-${n}`], gloss: null })),
        },
      };
      rerender(<FlipCard card={three} side="back" hintsShown={false} onFlip={vi.fn()} />);
      // 120px × fit within the 100px part (fitting allows 1px).
      await waitFor(() => expect(fitOf('back')).toBeLessThanOrEqual(101 / 120));
      expect(fitOf('back')).toBeGreaterThan(0.8);
    } finally {
      restore();
    }
  });

  it('never makes the main text smaller than 12px', () => {
    const restore = fakeLayout(1000, 28);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(fitOf('back')).toBeCloseTo(12 / 28, 3);
    restore();
  });

  it('starts the back text on the side its language reads from', () => {
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    const top = face('back').querySelector('.flip-card__top') as HTMLElement;
    expect(top).toHaveAttribute('dir', 'rtl');
    expect(top).toHaveClass('text-start');
  });
});

describe('the term on the back, in a small chip (D-162)', () => {
  const chip = () => screen.getByTestId('term-chip');

  it('shows the term in its own language and direction, with the whole term as its tooltip', () => {
    const card = makeCard(1);
    render(<FlipCard card={card} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(face('back')).toContainElement(chip());
    expect(chip()).toHaveTextContent(card.front.text);
    expect(chip()).toHaveAttribute('lang', card.direction.langSource);
    expect(chip()).toHaveAttribute('dir', card.direction.sourceDir);
    expect(chip()).toHaveAttribute('title', card.front.text);
  });

  /** jsdom has no layout: the chip is 200px wide and its text needs `need`px at full size (15px). */
  function fakeChip(need: number) {
    const isChip = (el: Element) => el.classList.contains('flip-card__term');
    const fit = (el: HTMLElement) => Number(el.style.getPropertyValue('--term-fit') || 1);
    const real = window.getComputedStyle;
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isChip(this) ? 200 : 0;
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isChip(this) ? Math.max(200, need * fit(this)) : 0;
      }),
      vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
        const style = real(el, pseudo);
        return isChip(el) ? ({ ...style, fontSize: '15px' } as CSSStyleDeclaration) : style;
      }),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }
  const termFit = () => Number(chip().style.getPropertyValue('--term-fit'));

  it('keeps full size when the term fits', () => {
    const restore = fakeChip(150);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(termFit()).toBe(1);
    restore();
  });

  it('a long term gets a smaller font, just enough to fit the width', () => {
    const restore = fakeChip(220);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(termFit()).toBeLessThan(200 / 220);
    expect(termFit()).toBeGreaterThan(0.85);
    restore();
  });

  it('never smaller than 12px: past that, the term is cut with "…"', () => {
    const restore = fakeChip(1000);
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    expect(termFit()).toBeCloseTo(12 / 15, 3);
    restore();
  });
});

describe('the term flies between the front and the chip as the card turns (D-162)', () => {
  /** Motion allowed, a layout with sizes, and an animation that lands when told to. */
  function fakeMotion(reduce = false) {
    const flights: { keyframes: Keyframe[]; land: () => void; cancel: () => void }[] = [];
    /** The card's own turn (D-283): every other animation, kept apart from the term's. */
    const turns: { el: HTMLElement; keyframes: Keyframe[] }[] = [];
    const real = window.getComputedStyle;
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40),
      vi
        .spyOn(window, 'getComputedStyle')
        .mockImplementation(
          (el, pseudo) => ({ ...real(el, pseudo), fontSize: '20px' }) as CSSStyleDeclaration,
        ),
    ];
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('no-preference') ? !reduce : reduce,
    }));
    const animate = vi.fn(function (this: HTMLElement, keyframes: Keyframe[]) {
      const flight = { onfinish: null as null | (() => void), cancel: vi.fn() };
      const term = this.matches('.flip-card__term-ghost, .flip-card__term');
      if (term) flights.push({ keyframes, land: () => flight.onfinish?.(), cancel: flight.cancel });
      else turns.push({ el: this, keyframes });
      return flight as unknown as Animation;
    });
    HTMLElement.prototype.animate = animate;
    return {
      flights,
      turns,
      restore: () => {
        spies.forEach((s) => s.mockRestore());
        vi.unstubAllGlobals();
        delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      },
    };
  }
  const ghost = () => document.querySelector('.flip-card__term-ghost');

  it('front to back: a copy flies to the chip; the term waits, and the text of the chip fades in', () => {
    const { flights, restore } = fakeMotion();
    try {
      const card = makeCard(1);
      const { rerender } = render(
        <FlipCard card={card} side="front" hintsShown={false} onFlip={vi.fn()} termAnimated />,
      );
      expect(ghost()).toBeNull();
      rerender(
        <FlipCard card={card} side="back" hintsShown={false} onFlip={vi.fn()} termAnimated />,
      );
      expect(ghost()).toHaveTextContent(card.front.text);
      expect(ghost()).toHaveAttribute('aria-hidden', 'true');
      expect(screen.getByTestId('front-text').style.visibility).toBe('hidden');
      // The copy starts big and ends small, fading out as the chip's text fades in.
      expect(flights).toHaveLength(2);
      expect(flights[0]?.keyframes[0]).toEqual({ transform: 'none', opacity: 1 });
      expect(flights[0]?.keyframes.at(-1)).toMatchObject({ opacity: 0 });
      expect(flights[1]?.keyframes[0]).toEqual({ color: 'transparent' });
      flights[0]?.land();
      expect(ghost()).toBeNull();
      expect(screen.getByTestId('front-text').style.visibility).toBe('');
    } finally {
      restore();
    }
  });

  it('back to front: it grows back into its place', () => {
    const { flights, restore } = fakeMotion();
    try {
      const card = makeCard(1);
      const { rerender } = render(
        <FlipCard card={card} side="back" hintsShown={false} onFlip={vi.fn()} termAnimated />,
      );
      rerender(
        <FlipCard card={card} side="front" hintsShown={false} onFlip={vi.fn()} termAnimated />,
      );
      // Starts small, fading in, and ends big on the real term.
      expect(flights).toHaveLength(1);
      expect(flights[0]?.keyframes[0]).toMatchObject({ opacity: 0 });
      expect(flights[0]?.keyframes.at(-1)).toEqual({ transform: 'none', opacity: 1 });
    } finally {
      restore();
    }
  });

  it('no flight: with "reduce motion", on a copy without it (previews), or on another card', () => {
    const turn = (props: { termAnimated?: boolean }, reduce = false, nextCard = false) => {
      const { flights, restore } = fakeMotion(reduce);
      try {
        const { rerender, unmount } = render(
          <FlipCard
            card={makeCard(1)}
            side="front"
            hintsShown={false}
            onFlip={vi.fn()}
            {...props}
          />,
        );
        rerender(
          <FlipCard
            card={makeCard(nextCard ? 2 : 1)}
            side="back"
            hintsShown={false}
            onFlip={vi.fn()}
            {...props}
          />,
        );
        const flown = flights.length;
        unmount();
        return flown;
      } finally {
        restore();
      }
    };
    expect(turn({ termAnimated: true }, true)).toBe(0);
    expect(turn({})).toBe(0);
    expect(turn({ termAnimated: true }, false, true)).toBe(0);
    expect(turn({ termAnimated: true })).toBeGreaterThan(0); // the control
  });
});

describe('the card turns with a lift, a shade and a sheen (D-283)', () => {
  /** Every animation runs, 40% of the way through, until it is cancelled. */
  function fakeMotion(reduce = false) {
    const turns: {
      el: HTMLElement;
      keyframes: Keyframe[];
      options: KeyframeAnimationOptions;
    }[] = [];
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('no-preference') ? !reduce : reduce,
    }));
    HTMLElement.prototype.animate = vi.fn(function (
      this: HTMLElement,
      keyframes: Keyframe[],
      options: KeyframeAnimationOptions,
    ) {
      turns.push({ el: this, keyframes, options });
      const turn = {
        playState: 'running',
        effect: { getComputedTiming: () => ({ progress: 0.4 }) },
        cancel: vi.fn(() => {
          turn.playState = 'idle';
        }),
      };
      return turn as unknown as Animation;
    });
    return {
      turns,
      restore: () => {
        vi.unstubAllGlobals();
        delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
      },
    };
  }
  const flipped = (
    props: { decorative?: boolean },
    { reduce = false, nextCard = false, to = 'back' as 'front' | 'back' } = {},
  ) => {
    const { turns, restore } = fakeMotion(reduce);
    const from = to === 'back' ? 'front' : 'back';
    try {
      const { rerender, unmount } = render(
        <FlipCard card={makeCard(1)} side={from} hintsShown={false} onFlip={vi.fn()} {...props} />,
      );
      expect(turns).toHaveLength(0); // never when a card first shows
      rerender(
        <FlipCard
          card={makeCard(nextCard ? 2 : 1)}
          side={to}
          hintsShown={false}
          onFlip={vi.fn()}
          {...props}
        />,
      );
      const result = [...turns];
      unmount();
      return result;
    } finally {
      restore();
    }
  };

  it('front to back: the card turns past flat and back, lifted halfway, and both faces light up', () => {
    const turns = flipped({});
    const card = turns.find((t) => t.el.hasAttribute('data-card-turn'));
    expect(card?.keyframes[0]).toMatchObject({ transform: 'rotateY(0deg)' });
    expect(card?.keyframes[1]?.transform).toContain('scale(1.045)');
    expect(card?.keyframes[2]?.transform).toContain('rotateY(187deg)');
    expect(card?.keyframes.at(-1)).toMatchObject({ transform: 'rotateY(180deg)' });
    // The bigger shadow on both faces, the shade and the sheen on both.
    expect(turns.filter((t) => t.el.matches('.card-shape__lift'))).toHaveLength(2);
    expect(turns.filter((t) => t.el.matches('.card-light__shade'))).toHaveLength(2);
    expect(turns.filter((t) => t.el.matches('.card-light__sheen'))).toHaveLength(2);
    // The front darkens as it leaves; the back starts dark and clears.
    const shade = (side: string) =>
      turns.find((t) => t.el.matches(`.card-light[data-side='${side}'] .card-light__shade`));
    expect(shade('front')?.keyframes[0]).toMatchObject({ opacity: 0 });
    expect(shade('back')?.keyframes.at(-1)).toMatchObject({ opacity: 0 });
  });

  it('back to front: the same turn the other way, landing past flat on the other side', () => {
    const card = flipped({}, { to: 'front' }).find((t) => t.el.hasAttribute('data-card-turn'));
    expect(card?.keyframes[0]).toMatchObject({ transform: 'rotateY(180deg)' });
    expect(card?.keyframes[2]?.transform).toContain('rotateY(-7deg)');
    expect(card?.keyframes.at(-1)).toMatchObject({ transform: 'rotateY(0deg)' });
  });

  it('flipped again mid-turn: it turns back from where it is, quicker, without a second lift', () => {
    const { turns, restore } = fakeMotion();
    try {
      const card = makeCard(1);
      const flip = (side: 'front' | 'back') => (
        <FlipCard card={card} side={side} hintsShown={false} onFlip={vi.fn()} />
      );
      const { rerender } = render(flip('front'));
      rerender(flip('back'));
      const count = turns.length;
      rerender(flip('front'));
      // Only the card itself moves, from its angle at the cut, for 40% of the turn's time.
      expect(turns.slice(count)).toHaveLength(1);
      const back = turns.at(-1);
      expect(back?.el.hasAttribute('data-card-turn')).toBe(true);
      expect(back?.keyframes).toHaveLength(2);
      expect(back?.keyframes.at(-1)).toEqual({ transform: 'rotateY(0deg)' });
      expect(back?.options.duration).toBe(240);
    } finally {
      restore();
    }
  });

  it('no turn: with "reduce motion", on a decorative copy, or for another card', () => {
    expect(flipped({}, { reduce: true })).toHaveLength(0);
    expect(flipped({ decorative: true })).toHaveLength(0);
    expect(flipped({}, { nextCard: true })).toHaveLength(0);
  });
});

describe('a long term on the front: one line first, then two even lines (D-164)', () => {
  /**
   * jsdom has no layout. The upper part is 300px wide and 100px tall. On one line the term is
   * `oneLine`px wide and 50px tall at full size; wrapped it fills the width and is 100px tall.
   */
  function fakeTerm(oneLine: number) {
    const isTop = (el: Element) => el.classList.contains('flip-card__top');
    const isMain = (el: HTMLElement) => el.hasAttribute('data-fit-main');
    const top = (el: HTMLElement) => el.closest('.flip-card__top') as HTMLElement;
    const fit = (el: HTMLElement) => Number(top(el).style.getPropertyValue('--fit') || 1);
    const nowrap = (main: HTMLElement) => main.style.whiteSpace === 'nowrap';
    const mainOf = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-fit-main]');
    const front = (el: HTMLElement) => el.closest('.flip-card__front') !== null;
    const textWidth = (main: HTMLElement) => (nowrap(main) ? oneLine * fit(main) : 300);
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isTop(this) ? 100 : 0;
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        const main = isTop(this) && front(this) ? mainOf(this) : null;
        return main ? (nowrap(main) ? 50 : 100) * fit(main) : 0;
      }),
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        return isTop(this) || (isMain(this) && front(this)) ? 300 : 0;
      }),
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
        this: HTMLElement,
      ) {
        if (isMain(this) && front(this)) return Math.max(300, textWidth(this));
        return isTop(this) ? 300 : 0;
      }),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }
  const term = () => screen.getByTestId('front-text');
  const frontFit = () =>
    Number(
      (face('front').querySelector('.flip-card__top') as HTMLElement).style.getPropertyValue(
        '--fit',
      ),
    );

  it('fits on one line: full size, one line', () => {
    const restore = fakeTerm(250);
    render(<FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />);
    expect(frontFit()).toBe(1);
    expect(term().style.whiteSpace).toBe('nowrap');
    restore();
  });

  it('a little too long: shrinks to stay on one line', () => {
    const restore = fakeTerm(400); // fits at 75%
    render(<FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />);
    expect(frontFit()).toBeLessThanOrEqual(301 / 400); // fitting allows 1px
    expect(frontFit()).toBeGreaterThan(0.73);
    expect(term().style.whiteSpace).toBe('nowrap');
    restore();
  });

  it('too long for one line at 70%: two even lines, at the largest size that fits', () => {
    const restore = fakeTerm(500); // one line would need 60%
    render(<FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />);
    expect(term().style.whiteSpace).toBe('');
    expect(term()).toHaveClass('text-balance');
    expect(frontFit()).toBe(1); // two lines fit at full size
    restore();
  });
});

describe("a gloss card's gloss: one line first, then it wraps at the compact size (D-230)", () => {
  /**
   * jsdom has no layout. The back text is 300px wide; on one line a gloss is `oneLine`px wide at the
   * headline size and half of it at the compact one. The upper part is 100px tall and needs `tall`.
   */
  function fakeGloss(oneLine: number, tall = 50) {
    const isTop = (el: Element) => el.classList.contains('flip-card__top');
    const isGloss = (el: Element) => el.hasAttribute('data-one-line');
    const top = (el: HTMLElement) => el.closest('.flip-card__top') as HTMLElement;
    const fit = (el: HTMLElement) => Number(top(el).style.getPropertyValue('--fit') || 1);
    const grow = (el: HTMLElement) => Number(top(el).style.getPropertyValue('--gloss-grow') || 1);
    const get = (prop: 'clientHeight' | 'scrollHeight' | 'clientWidth' | 'scrollWidth') =>
      vi.spyOn(HTMLElement.prototype, prop, 'get');
    const spies = [
      get('clientHeight').mockImplementation(function (this: HTMLElement) {
        return isTop(this) ? 100 : 0;
      }),
      get('scrollHeight').mockImplementation(function (this: HTMLElement) {
        return isTop(this) ? tall * fit(this) : 0;
      }),
      get('clientWidth').mockImplementation(function (this: HTMLElement) {
        return isTop(this) || isGloss(this) ? 300 : 0;
      }),
      get('scrollWidth').mockImplementation(function (this: HTMLElement) {
        if (!isGloss(this)) return isTop(this) ? 300 : 0;
        const width = oneLine * (0.5 + 0.5 * grow(this));
        return this.style.whiteSpace === 'nowrap' ? Math.max(300, width) : 300;
      }),
    ];
    return () => spies.forEach((s) => s.mockRestore());
  }
  const glossCard = (glosses = ['A synthetic gloss']) =>
    makeCard(1, {
      direction: { langSource: 'en', langTarget: 'en', sourceDir: 'ltr', targetDir: 'ltr' },
      back: {
        kind: 'gloss',
        meanings: glosses.map((gloss) => ({ translations: [], gloss })),
        literal: [],
        literalSameAsTranslation: false,
      },
    });
  const show = (card: CardView) =>
    render(<FlipCard card={card} side="back" hintsShown={false} onFlip={vi.fn()} />);
  const part = () => face('back').querySelector('.flip-card__top') as HTMLElement;
  const size = (name: string) => part().style.getPropertyValue(name);
  const gloss = () => part().querySelector('[data-one-line]') as HTMLElement;

  it('fits on one line: the headline size', () => {
    const restore = fakeGloss(280);
    show(glossCard());
    expect(size('--gloss-grow')).toBe('');
    expect(size('--fit')).toBe('1');
    expect(gloss().style.whiteSpace).toBe('nowrap');
    restore();
  });

  it('too long for that: the largest size that keeps it on one line', () => {
    const restore = fakeGloss(400); // one line at 75%: halfway between the two sizes
    show(glossCard());
    expect(Number(size('--gloss-grow'))).toBeGreaterThan(0.48);
    expect(Number(size('--gloss-grow'))).toBeLessThan(0.52);
    expect(gloss().style.whiteSpace).toBe('nowrap');
    restore();
  });

  it('too long even at the compact size: it wraps at that size, however long it is', () => {
    const restore = fakeGloss(700);
    show(glossCard());
    expect(size('--gloss-grow')).toBe('0');
    expect(size('--fit')).toBe('1');
    expect(gloss().style.whiteSpace).toBe('');
    restore();
  });

  it('still too tall at the compact size: everything shrinks to fit', () => {
    const restore = fakeGloss(700, 125);
    show(glossCard(['First synthetic gloss', 'Second synthetic gloss']));
    expect(size('--gloss-grow')).toBe('0');
    expect(Number(size('--fit'))).toBeGreaterThan(0.78);
    expect(Number(size('--fit'))).toBeLessThanOrEqual(0.81);
    restore();
  });

  it("only a gloss card's: a translation card's lines keep their own sizes", () => {
    show(
      makeCard(1, {
        back: {
          kind: 'translation',
          meanings: [{ translations: ['א'], gloss: 'פירוש-א' }],
          literal: [],
          literalSameAsTranslation: false,
        },
      }),
    );
    expect(part().querySelector('[data-one-line]')).toBeNull();
  });
});

describe('the hints area scrolls only when it has to (D-231)', () => {
  /** jsdom has no layout: an area 200px tall, its hints `height`px, and Flip from y = 150 down. */
  function fakeHints(height: number, barWidth = 0) {
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top }) as DOMRect;
    const spies = [
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200),
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height),
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(height + 50),
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100),
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100 - barWidth),
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        return this.classList.contains('flip-card__flip') ? rect(150, 200) : rect(0, height);
      }),
    ];
    // The words end 20px above the bottom of their box. (jsdom's Range has no such method.)
    const range = Range.prototype as Partial<Range>;
    range.getClientRects = () => [rect(0, height - 20)] as unknown as DOMRectList;
    return () => {
      spies.forEach((s) => s.mockRestore());
      delete range.getClientRects;
    };
  }
  const twoMeanings = makeCard(1, {
    multipleMeanings: true,
    back: back({
      meanings: [
        { translations: ['א'], gloss: null },
        { translations: ['ב'], gloss: null },
      ],
    }),
    extras: [
      { hints: ['First hint.'], synonyms: [] },
      { hints: ['Second hint.'], synonyms: [] },
    ],
  });

  it.each([
    ['all in view and clear of Flip: nothing to scroll', 120, true],
    ["only a box's empty edge behind Flip: nothing to scroll", 160, true],
    ['words behind Flip: scrolls, to bring them clear', 180, false],
    ['taller than the area: scrolls', 260, false],
  ])('%s', (_name, height, fits) => {
    const restore = fakeHints(height);
    render(<FlipCard card={twoMeanings} side="back" hintsShown onFlip={vi.fn()} />);
    for (const side of ['front', 'back'] as const)
      expect(face(side).querySelector('.hints-area')!.hasAttribute('data-fits')).toBe(fits);
    restore();
  });

  it.each([
    ['a scrollbar that floats and hides itself (phones): the area draws its own', 260, 0, true],
    ["a scrollbar that takes width (desktop): the system's stays", 260, 10, false],
    ['nothing to scroll: none', 120, 0, false],
  ])('%s (D-232)', (_name, height, barWidth, own) => {
    const restore = fakeHints(height, barWidth);
    const { rerender } = render(
      <FlipCard card={twoMeanings} side="front" hintsShown={false} onFlip={vi.fn()} />,
    );
    const has = (side: 'front' | 'back') =>
      face(side).querySelector('.hints-area')!.hasAttribute('data-own-bar');
    expect(has('back')).toBe(own);
    expect(has('front')).toBe(false); // covered, the hints don't scroll
    rerender(<FlipCard card={twoMeanings} side="front" hintsShown onFlip={vi.fn()} />);
    expect(has('front')).toBe(own);
    restore();
  });
});
