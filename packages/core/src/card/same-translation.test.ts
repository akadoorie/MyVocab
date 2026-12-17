import { describe, expect, it } from 'vitest';
import { sharedTranslationRuns, unglossedTwins } from './same-translation';
import type { ReadyCard } from './types';

// Placeholder text only.
const back = (
  meanings: [string[], string | null][],
  kind: 'translation' | 'gloss' = 'translation',
): ReadyCard['back'] => ({
  kind,
  meanings: meanings.map(([translations, gloss]) => ({ translations, gloss })),
  literal: [],
  literalSameAsTranslation: false,
});

describe('the same translation on two meanings (D-291)', () => {
  it('neighbours with the same translations and a gloss each: one run', () => {
    expect(
      sharedTranslationRuns(
        back([
          [['מילה-א'], 'גלוס א'],
          [['מילה-א'], 'גלוס ב'],
        ]),
      ),
    ).toEqual([[0, 1]]);
    // A third, different one stays on its own; so do the same ones apart, or in another order.
    expect(
      sharedTranslationRuns(
        back([
          [['מילה-א'], 'גלוס א'],
          [['מילה-א'], 'גלוס ב'],
          [['מילה-ב'], 'גלוס ג'],
          [['מילה-א'], 'גלוס ד'],
        ]),
      ),
    ).toEqual([[0, 1]]);
    expect(
      sharedTranslationRuns(
        back([
          [['מילה-א', 'מילה-ב'], 'א'],
          [['מילה-ב', 'מילה-א'], 'ב'],
        ]),
      ),
    ).toEqual([]);
  });

  it('a gloss missing: no run, and the editor names the meaning without one', () => {
    const one = back([
      [['מילה-א'], 'גלוס א'],
      [['מילה-א'], null],
    ]);
    expect(sharedTranslationRuns(one)).toEqual([]);
    expect(unglossedTwins(one)).toEqual([{ index: 1, same: 0 }]);
    const none = back([
      [['מילה-א'], null],
      [['מילה-א'], null],
      [['מילה-ב'], null],
    ]);
    expect(unglossedTwins(none)).toEqual([
      { index: 0, same: 1 },
      { index: 1, same: 0 },
    ]);
  });

  it('a gloss card is never combined nor warned', () => {
    const g = back(
      [
        [[], 'גלוס'],
        [[], 'גלוס'],
      ],
      'gloss',
    );
    expect(sharedTranslationRuns(g)).toEqual([]);
    expect(unglossedTwins(g)).toEqual([]);
  });
});
