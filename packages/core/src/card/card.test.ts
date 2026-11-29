import { describe, expect, it } from 'vitest';
import { makeIdiom, makeTerm, meaning } from '../test-fixtures';
import { CardBuildError, buildCard } from './build-card';
import { isPlayable, playableTargets, strategyFor } from './strategies';

describe('buildCard: translation cards', () => {
  it('shows a plain word with one translation and no explanation (fork)', () => {
    const fork = makeTerm({
      id: 't-fork',
      text: 'fork',
      meanings: [meaning({ terms: [{ termId: 'he-1', lang: 'he', text: 'מזלג' }] })],
    });
    const card = buildCard(fork, 'he');
    expect(card).toEqual({
      termId: 't-fork',
      multipleMeanings: false,
      front: { text: 'fork' },
      back: {
        kind: 'translation',
        meanings: [{ translations: ['מזלג'], explanation: null }],
        literal: [],
        literalSameAsTranslation: false,
      },
      extras: [{ hints: [], synonyms: [] }],
    });
  });

  it('shows an idiom with its translation, explanation and literal translation', () => {
    const card = buildCard(makeIdiom(), 'he');
    expect(card.back.meanings).toEqual([
      { translations: ['אחת ליובל'], explanation: 'לעיתים רחוקות מאוד' },
    ]);
    expect(card.back.literal).toEqual(['פעם בירח כחול']);
    expect(card.extras).toEqual([
      { hints: ['We only eat out once in a blue moon.'], synonyms: [] },
    ]);
  });

  it('numbers several meanings: Date → Hebrew shows its three meanings in order', () => {
    const card = buildCard(makeTerm(), 'he');
    expect(card.multipleMeanings).toBe(true);
    expect(card.back.meanings.map((m) => m.translations)).toEqual([['תאריך'], ['פגישה'], ['תמר']]);
    // Hints stay with their meaning.
    expect(card.extras.map((e) => e.hints)).toEqual([
      ['What is the date today?'],
      [],
      ['Dates grow on palm trees.'],
    ]);
  });

  it('uses the explanation as the main line when a meaning has no translation', () => {
    const term = makeTerm({
      meanings: [meaning({ explanations: { he: 'בהצלחה' } })],
      literal: { he: ['תשבור רגל'] },
    });
    const card = buildCard(term, 'he');
    expect(card.back.meanings).toEqual([{ translations: [], explanation: 'בהצלחה' }]);
    expect(card.back.literal).toEqual(['תשבור רגל']);
  });

  it('skips meanings with nothing to show in the target language', () => {
    const term = makeTerm({
      meanings: [
        meaning({ meaningId: 'a', explanations: { en: 'only English' } }),
        meaning({ meaningId: 'b', terms: [{ termId: 'x', lang: 'he', text: 'עברית' }] }),
      ],
    });
    const card = buildCard(term, 'he');
    expect(card.back.meanings).toHaveLength(1);
    expect(card.multipleMeanings).toBe(false);
  });

  it('marks "Translation (also literally)" only with exactly one translation', () => {
    const one = makeIdiom({ literal: {}, literalSameAsTranslation: ['he'] });
    expect(buildCard(one, 'he').back).toMatchObject({
      literal: [],
      literalSameAsTranslation: true,
    });

    const two = makeIdiom({
      literal: {},
      literalSameAsTranslation: ['he'],
      meanings: [
        meaning({
          terms: [
            { termId: 'a', lang: 'he', text: 'אחת ליובל' },
            { termId: 'b', lang: 'he', text: 'פעם ביובל' },
          ],
        }),
      ],
    });
    expect(buildCard(two, 'he').back.literalSameAsTranslation).toBe(false);
  });

  it('lists exact synonyms (same-language terms) before other synonyms, without repeats', () => {
    const swift = makeTerm({
      text: 'swift',
      meanings: [
        meaning({
          terms: [
            { termId: 'f', lang: 'en', text: 'fast' },
            { termId: 'q', lang: 'en', text: 'quick' },
            { termId: 'h', lang: 'he', text: 'מהיר' },
          ],
          otherSynonyms: ['brisk', 'Fast', 'swift'],
        }),
      ],
    });
    expect(buildCard(swift, 'he').extras[0]?.synonyms).toEqual(['fast', 'quick', 'brisk']);
  });
});

describe('buildCard: explanation cards', () => {
  it('shows the explanations in the term language, numbered by meaning', () => {
    const card = buildCard(makeTerm(), 'en');
    expect(card.back.kind).toBe('explanation');
    expect(card.back.meanings).toEqual([
      { translations: [], explanation: 'A particular day of the month or year' },
      { translations: [], explanation: 'The sweet brown fruit of the date palm' },
    ]);
    expect(card.back.literal).toEqual([]);
  });

  it('refuses a direction with nothing to show', () => {
    const fork = makeTerm({
      meanings: [meaning({ terms: [{ termId: 'he-1', lang: 'he', text: 'מזלג' }] })],
    });
    expect(() => buildCard(fork, 'en')).toThrow(CardBuildError);
    expect(() => buildCard(fork, 'ar')).toThrow(CardBuildError);
  });
});

describe('playability', () => {
  it('follows what the card back can show', () => {
    expect(isPlayable(makeTerm(), 'he')).toBe(true);
    expect(isPlayable(makeTerm(), 'en')).toBe(true);
    expect(isPlayable(makeTerm(), 'ar')).toBe(false);
    expect(playableTargets(makeTerm(), ['en', 'he', 'ar'])).toEqual(['en', 'he']);
    expect(isPlayable(makeTerm({ meanings: [] }), 'he')).toBe(false);
  });

  it('chooses the strategy by whether the languages differ', () => {
    expect(strategyFor('en', 'he').kind).toBe('translation');
    expect(strategyFor('he', 'he').kind).toBe('explanation');
  });
});
