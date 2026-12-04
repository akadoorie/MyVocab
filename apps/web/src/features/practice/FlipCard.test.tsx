import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { activateLocale } from '../../strings';
import { makeCard } from '../../test/fixtures';
import type { CardView } from './card-view';
import { FlipCard } from './FlipCard';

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
    expect(screen.getAllByText('EN → HE')).toHaveLength(2);
    expect(screen.queryByTestId('front-hints')).not.toBeInTheDocument();
    expect(face('front')).toHaveAttribute('aria-hidden', 'false');
    expect(face('back')).toHaveAttribute('aria-hidden', 'true');
    expect(face('back')).toHaveAttribute('inert');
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
    expect(screen.getByText('sample-1')).toHaveAttribute('lang', 'en');
    const answer = face('back').querySelector('.flip-card__top') as HTMLElement;
    expect(answer).toHaveAttribute('lang', 'he');
    expect(answer).toHaveAttribute('dir', 'rtl');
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
    const answer = face('back');
    expect(within(answer).getByText('מילה-א, מילה-ב')).toBeVisible();
    // The labels are in the answer's language (D-097): Hebrew here.
    expect(within(answer).getByText('תרגום')).toBeVisible();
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
    expect(face('back')).toHaveTextContent(/תרגום\s*\(גם מילולית\)/);
    expect(screen.queryByTestId('literal')).not.toBeInTheDocument();
  });

  it('two meanings: numbered on the back, and their hints numbered the same way', () => {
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
    expect(screen.getByTestId('back-meaning-1')).toHaveTextContent(/1\.\s*תאריך/);
    expect(screen.getByTestId('gloss-2')).toHaveTextContent(/2\.\s*פרי/);
    const hints = screen.getByTestId('back-hints');
    expect(hints).toHaveTextContent(/1\.\s*•?\s*First hint\./);
    expect(hints).toHaveTextContent(/2\.\s*Synonyms: alt\s*•?\s*Second hint\./);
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
    expect(within(face('back')).getByText('Gloss (explanation)')).toBeVisible();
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
      (top) => 40 * Math.max(1, top.querySelectorAll('.flip-card__answer > .contents').length),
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

  it('starts the answer on the side its language reads from', () => {
    render(<FlipCard card={makeCard(1)} side="back" hintsShown={false} onFlip={vi.fn()} />);
    const top = face('back').querySelector('.flip-card__top') as HTMLElement;
    expect(top).toHaveAttribute('dir', 'rtl');
    expect(top).toHaveClass('text-start');
  });
});
