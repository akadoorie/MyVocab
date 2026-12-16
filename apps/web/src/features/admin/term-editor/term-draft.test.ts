import { adminTermSaveSchema, type AdminTerm, type TermMeaningsBrief } from '@myvocab/contracts';
import { buildCard } from '@myvocab/core';
import { describe, expect, it } from 'vitest';
import {
  changesOf,
  draftOf,
  isBlank,
  joinedMeaning,
  keysOnCard,
  moved,
  newMeaning,
  termDataOf,
  type TermDraft,
} from './term-draft';

// Synthetic content only.
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const term = (n: number, lang: string, text: string) => ({
  termId: id(n),
  lang,
  text,
  isCard: false,
  awaitingApproval: false,
  hints: [] as string[],
  otherSynonyms: [] as string[],
});
const TERM: AdminTerm = {
  termId: id(1),
  text: 'sample-term',
  lang: 'en',
  isCard: true,
  awaitingApproval: false,
  inSampleSet: true,
  topicIds: [2, 1],
  topics: [],
  literal: { he: ['מילולי'] },
  literalSameAsTranslation: [],
  meanings: [
    {
      meaningId: id(2),
      version: 3,
      glosses: { en: 'First gloss' },
      terms: [term(4, 'en', 'sample-synonym'), term(5, 'he', 'מילה')],
      hints: ['First hint.', 'Second hint.'],
      otherSynonyms: ['close-word'],
    },
    {
      meaningId: id(3),
      version: 1,
      glosses: {},
      terms: [term(6, 'he', 'אחרת')],
      hints: [],
      otherSynonyms: [],
    },
  ],
  version: 7,
  createdAt: 1,
  updatedAt: 1,
  savedCount: 0,
  warnings: [],
  playableTargets: ['he', 'en'],
};
const edit = (change: (d: TermDraft) => void) => {
  const draft = structuredClone(draftOf(TERM));
  change(draft);
  const changes = changesOf(draft, TERM);
  // Whatever the page sends, the server's schema takes.
  expect(adminTermSaveSchema.parse(changes.body)).toEqual(changes.body);
  return changes;
};

describe('changesOf', () => {
  it('an untouched draft: no changes, every meaning kept as it is', () => {
    const { count, body } = edit(() => undefined);
    expect(count).toBe(0);
    expect(body).toEqual({
      version: 7,
      meanings: [
        { meaningId: id(2), version: 3 },
        { meaningId: id(3), version: 1 },
      ],
      removeMeanings: [],
    });
  });

  it('each field changed counts once, and only what changed is sent', () => {
    const { count, body } = edit((d) => {
      d.text = ' renamed ';
      d.isCard = false;
      d.topicIds = [1];
      d.literal.he = ['אחר'];
      const [first] = d.meanings;
      first!.glosses = { en: '', he: 'פירוש' };
      first!.hints = ['Second hint.', 'First hint.'];
      first!.otherSynonyms = [];
      first!.terms = first!.terms.filter((t) => t.lang !== 'he');
    });
    expect(count).toBe(9);
    expect(body).toEqual({
      version: 7,
      text: 'renamed',
      isCard: false,
      topicIds: [1],
      literal: { he: ['אחר'] },
      literalSameAsTranslation: [],
      meanings: [
        {
          meaningId: id(2),
          version: 3,
          glosses: { en: null, he: 'פירוש' },
          removeTerms: [id(5)],
          hints: ['Second hint.', 'First hint.'],
          otherSynonyms: [],
        },
        { meaningId: id(3), version: 1 },
      ],
      removeMeanings: [],
    });
  });

  it('text typed in an "Add…" box counts and is sent, once, without Enter', () => {
    const { count, body } = edit((d) => {
      const [first] = d.meanings;
      first!.typedTerms = { he: ' חדשה ', en: 'SAMPLE-TERM' }; // the second is the term itself
      first!.typedHint = 'Third hint.';
      first!.typedOtherSynonym = 'Close-Word'; // already there
      d.typedLiteral.he = 'עוד';
    });
    expect(count).toBe(3);
    expect(body.literal).toEqual({ he: ['מילולי', 'עוד'] });
    expect(body.meanings[0]).toEqual({
      meaningId: id(2),
      version: 3,
      addTerms: [{ lang: 'he', text: 'חדשה' }],
      hints: ['First hint.', 'Second hint.', 'Third hint.'],
    });
  });

  it('an emptied entry is removed; undoing an edit leaves nothing to save', () => {
    expect(edit((d) => void (d.meanings[0]!.hints[1] = '  ')).body.meanings[0]).toMatchObject({
      hints: ['First hint.'],
    });
    expect(
      edit((d) => {
        d.text = 'sample-term ';
        d.meanings[0]!.glosses.en = 'First gloss';
        d.meanings[0]!.glosses.he = ' ';
      }).count,
    ).toBe(0);
    // A synonym taken off and found again is the same term.
    expect(
      edit((d) => {
        const [synonym, ...rest] = d.meanings[0]!.terms;
        d.meanings[0]!.terms = [...rest, synonym!];
      }).count,
    ).toBe(0);
  });

  it('"Same as the translation" drops the entries from the save, not from the page', () => {
    const draft = draftOf(TERM);
    draft.sameAsTranslation = ['he'];
    const { count, body } = changesOf(draft, TERM);
    expect(count).toBe(1);
    expect(body).toMatchObject({ literal: {}, literalSameAsTranslation: ['he'] });
    expect(draft.literal.he).toEqual(['מילולי']);
  });

  it('meanings: moved, removed, new and joined, in the order on the page', () => {
    const found: TermMeaningsBrief = {
      ...term(7, 'he', 'נמצאה'),
      meanings: [{ meaningId: id(8), glosses: { en: 'Theirs' }, terms: [term(9, 'en', 'theirs')] }],
    };
    const { count, body, keys } = edit((d) => {
      const fresh = newMeaning('new-1');
      fresh.typedTerms = { he: 'חדשה', en: 'own-synonym' };
      fresh.glosses = { he: 'פירוש' };
      const joined = joinedMeaning({ ...newMeaning('new-2'), hints: ['Mine.'] }, found, id(8));
      expect(joined.terms.map((t) => t.text)).toEqual(['נמצאה', 'theirs']);
      d.meanings = [fresh, d.meanings[1]!, joined, newMeaning('new-3')];
    });
    // Two added, one removed; the one left hasn't moved, and the empty one is ignored.
    expect(count).toBe(3);
    expect(keys).toEqual(['new-1', id(3), 'new-2']);
    expect(body.removeMeanings).toEqual([id(2)]);
    expect(body.meanings).toEqual([
      {
        new: {
          glosses: { he: 'פירוש' },
          translations: { he: ['חדשה'], en: ['own-synonym'] },
          hints: [],
          otherSynonyms: [],
        },
      },
      { meaningId: id(3), version: 1 },
      { join: id(8), hints: ['Mine.'] },
    ]);
    expect(edit((d) => void d.meanings.reverse()).count).toBe(1);
  });
});

describe('the card and the page', () => {
  it('the card shows the draft, typed text included; only meanings with something to show are on it', () => {
    const draft = draftOf(TERM);
    draft.text = 'typed-term';
    draft.meanings[1]!.typedTerms = { he: 'נוספת' };
    draft.meanings.push(newMeaning('new-1'));
    const data = termDataOf(draft, TERM);
    const card = buildCard(data, 'he');
    expect(card.front.text).toBe('typed-term');
    expect(card.back.meanings.map((m) => m.translations)).toEqual([['מילה'], ['אחרת', 'נוספת']]);
    expect(card.back.literal).toEqual(['מילולי']);
    expect(keysOnCard(data, 'he')).toEqual([id(2), id(3)]);
    expect(keysOnCard(data, 'en')).toEqual([id(2)]);
  });

  it('a saved term keeps the keys its meanings had, so the fields stay on the page', () => {
    expect(draftOf(TERM, ['new-1']).meanings.map((m) => m.key)).toEqual(['new-1', id(3)]);
  });

  it('a blank new meaning is one with nothing typed', () => {
    const blank = { ...newMeaning('new-1'), typedHint: ' ' };
    expect(isBlank(blank, 'en')).toBe(true);
    expect(isBlank({ ...blank, typedTerms: { he: 'x' } }, 'en')).toBe(false);
    expect(isBlank(draftOf(TERM).meanings[0]!, 'en')).toBe(false);
  });

  it('moved() puts one entry in another place', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b'], 1, 2)).toEqual(['a', 'b']);
  });
});
