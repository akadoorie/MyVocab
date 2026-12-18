import { describe, expect, it } from 'vitest';
import { makeIdiom, makeTerm, meaning } from '../test-fixtures';
import { buildCard } from './build-card';
import { readStoredCard, storedCard } from './stored-card';
import type { ReadyCard } from './types';

const roundTrip = (card: ReadyCard) =>
  readStoredCard(JSON.stringify(storedCard(card)), card.termId);

describe('stored cards (D-296)', () => {
  const cards: [string, ReadyCard][] = [
    ['several meanings, hints on some', buildCard(makeTerm(), 'he')],
    ['translation, gloss, literal and a hint', buildCard(makeIdiom(), 'he')],
    [
      'same as the translation',
      buildCard(makeIdiom({ literal: {}, literalSameAsTranslation: ['he'] }), 'he'),
    ],
    ['gloss card', buildCard(makeTerm({ meanings: [meaning({ glosses: { en: 'g' } })] }), 'en')],
    [
      'synonyms',
      buildCard(
        makeTerm({
          meanings: [
            meaning({
              terms: [
                { termId: 'x', lang: 'en', text: 'y' },
                { termId: 'z', lang: 'he', text: 'w' },
              ],
              otherSynonyms: ['v'],
            }),
          ],
        }),
        'he',
      ),
    ],
  ];

  it.each(cards)('reads back exactly the card that was built: %s', (_, card) => {
    expect(roundTrip(card)).toEqual(card);
  });

  it('stores no ID and no empty or "no" values', () => {
    const card = buildCard(
      makeTerm({ meanings: [meaning({ terms: [{ termId: 'x', lang: 'he', text: 'w' }] })] }),
      'he',
    );
    expect(storedCard(card)).toEqual({
      front: { text: card.front.text },
      back: { kind: 'translation', meanings: [{ translations: ['w'] }] },
      extras: [{}],
    });
    expect(JSON.stringify(storedCard(card)).length).toBeLessThan(JSON.stringify(card).length / 2);
  });

  it('reads a card stored whole, as before', () => {
    const card = buildCard(makeIdiom(), 'he');
    expect(readStoredCard(JSON.stringify(card), card.termId)).toEqual(card);
  });
});
