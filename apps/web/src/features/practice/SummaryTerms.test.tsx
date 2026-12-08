import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeCard, termIdOf } from '../../test/fixtures';
import { summaryTerms, SummaryTermsPanel } from './SummaryTerms';

const cards = new Map(
  [
    makeCard(1),
    makeCard(2),
    makeCard(3, {
      multipleMeanings: true,
      back: {
        kind: 'translation',
        meanings: [
          { translations: ['גבוה', 'רם'], gloss: null },
          { translations: [], gloss: 'הסבר קצר' },
          { translations: ['עליון'], gloss: 'נכתב' },
        ],
        literal: [],
        literalSameAsTranslation: false,
      },
    }),
    makeCard(4, {
      back: {
        kind: 'gloss',
        meanings: [{ translations: [], gloss: 'a short explanation' }],
        literal: [],
        literalSameAsTranslation: false,
      },
    }),
  ].map((c) => [c.termId, c]),
);

describe('the summary’s term lists (D-178)', () => {
  it('Already knew: round 1 in the order known; Learned here: by round, the hardest last', () => {
    const lists = summaryTerms(
      [
        { id: termIdOf(2), round: 1 },
        { id: termIdOf(3), round: 3 },
        { id: termIdOf(1), round: 1 },
        { id: termIdOf(4), round: 2 },
      ],
      cards,
    );
    expect(lists.alreadyKnew.map((t) => t.text)).toEqual(['sample-2', 'sample-1']);
    expect(lists.learned.map((t) => [t.text, t.round])).toEqual([
      ['sample-4', 2],
      ['sample-3', 3],
    ]);
  });

  it('every meaning, one line each: its translations, else its gloss (D-179)', () => {
    const lists = summaryTerms(
      [
        { id: termIdOf(1), round: 2 },
        { id: termIdOf(3), round: 2 },
        { id: termIdOf(4), round: 2 },
      ],
      cards,
    );
    expect(lists.learned.map((t) => t.meanings)).toEqual([
      ['מילה-1'],
      ['גבוה, רם', 'הסבר קצר', 'עליון'],
      ['a short explanation'],
    ]);
  });

  it('a tap shows the meanings stacked, numbered when there are two or more (D-179)', () => {
    const { learned } = summaryTerms(
      [
        { id: termIdOf(1), round: 2 },
        { id: termIdOf(3), round: 2 },
      ],
      cards,
    );
    render(<SummaryTermsPanel title="Learned here" terms={learned} showRounds onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /sample-3/ }));
    expect(screen.getAllByTestId('summary-term-meaning').map((m) => m.textContent)).toEqual([
      '1.גבוה, רם',
      '2.הסבר קצר',
      '3.עליון',
    ]);
    fireEvent.click(screen.getByRole('button', { name: /sample-1/ }));
    expect(screen.getAllByTestId('summary-term-meaning').map((m) => m.textContent)).toEqual([
      'מילה-1',
    ]);
  });

  it("each term's row follows the term's language, not the app's (left for English in Hebrew)", () => {
    const { learned } = summaryTerms([{ id: termIdOf(1), round: 2 }], cards);
    render(
      <div dir="rtl">
        <SummaryTermsPanel title="למדתי כאן" terms={learned} showRounds onClose={vi.fn()} />
      </div>,
    );
    expect(screen.getByTestId('summary-term-row')).toHaveAttribute(
      'dir',
      learned[0]!.card.direction.sourceDir,
    );
    expect(learned[0]!.card.direction.sourceDir).toBe('ltr');
  });

  it('opens with its top and sides on the tiles, whatever its length (D-182)', () => {
    const tiles = document.createElement('div');
    document.body.appendChild(tiles);
    tiles.getBoundingClientRect = () =>
      ({ top: 140, left: 40, width: 300, height: 200, right: 340, bottom: 340 }) as DOMRect;
    const { learned } = summaryTerms([{ id: termIdOf(1), round: 2 }], cards);
    render(
      <SummaryTermsPanel
        title="Learned here"
        terms={learned}
        showRounds
        onClose={vi.fn()}
        anchor={{ current: tiles }}
      />,
    );
    const panel = screen.getByRole('dialog');
    expect(panel.style).toMatchObject({
      position: 'fixed',
      top: '140px',
      left: '40px',
      width: '300px',
    });
    expect(panel.style.maxHeight).toBe(`${window.innerHeight - 140 - 16}px`);
    tiles.remove();
  });
});
