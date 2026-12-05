import { describe, expect, it } from 'vitest';
import { makeCard, termIdOf } from '../../test/fixtures';
import { summaryTerms } from './SummaryTerms';

const cards = new Map(
  [
    makeCard(1),
    makeCard(2),
    makeCard(3),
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

  it('the meaning: the first translation, or the gloss on a same-language card', () => {
    const lists = summaryTerms(
      [
        { id: termIdOf(1), round: 2 },
        { id: termIdOf(4), round: 2 },
      ],
      cards,
    );
    expect(lists.learned.map((t) => t.answer)).toEqual(['מילה-1', 'a short explanation']);
  });
});
