import { describe, expect, it } from 'vitest';
import { DEFAULT_CARD_LABELS, EMPTY_CARD_LABELS, resolveCardLabels } from './card-labels';

describe('resolveCardLabels (D-229)', () => {
  it('takes each label from the language, else from the English row, else the built-in English', () => {
    const labels = resolveCardLabels(
      { ...EMPTY_CARD_LABELS, synonyms: 'مرادفات', gloss: '  ' },
      { ...EMPTY_CARD_LABELS, gloss: 'Meaning' },
    );
    expect(labels).toEqual({ ...DEFAULT_CARD_LABELS, synonyms: 'مرادفات', gloss: 'Meaning' });
  });

  it('a language with no labels at all gets the English ones', () => {
    expect(resolveCardLabels(undefined)).toEqual(DEFAULT_CARD_LABELS);
    expect(resolveCardLabels({})).toEqual(DEFAULT_CARD_LABELS);
  });
});
