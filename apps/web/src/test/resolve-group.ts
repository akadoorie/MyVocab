import type { MeaningGroup } from '@myvocab/contracts';
import type { TermData } from '@myvocab/core';

/**
 * A small synthetic mix-up for the Resolve page's tests (D-288), placeholder terms only. T1 is on A
 * and C, H1 on A and B; B and C have alike Hebrew glosses; C's hints don't contain their terms.
 */
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const [T1, T2, H1, H2] = [id(1), id(2), id(3), id(4)];
export const [MA, MB, MC] = [id(11), id(12), id(13)];

type Link = { termId: string; hints?: string[]; otherSynonyms?: string[] };
const meaning = (meaningId: string, glosses: Record<string, string>, links: Link[]) => ({
  meaningId,
  version: 1,
  glosses,
  terms: links.map((l) => ({ hints: [], otherSynonyms: [], ...l })),
});
const TEXT: Record<string, [string, string, boolean]> = {
  [T1]: ['en', 'sample-a', true],
  [T2]: ['en', 'sample-b', false],
  [H1]: ['he', 'מילה-א', true],
  [H2]: ['he', 'מילה-ב', false],
};

export function group(): MeaningGroup {
  const meanings = [
    meaning(MA, { en: 'First sense' }, [
      { termId: T1, hints: ['A sample-a here.'] },
      { termId: H1 },
    ]),
    meaning(MB, { he: 'בד דוגמה' }, [{ termId: T2 }, { termId: H1 }]),
    meaning(MC, { he: 'פירוש הדוגמה' }, [
      { termId: T1, hints: ['Nothing to bold.'] },
      { termId: H2, hints: ['רמז-ב'] },
    ]),
  ];
  const data = (termId: string): TermData => {
    const [lang, text] = TEXT[termId]!;
    return {
      id: termId,
      lang,
      text,
      literal: {},
      literalSameAsTranslation: [],
      meanings: meanings
        .filter((m) => m.terms.some((t) => t.termId === termId))
        .map((m) => ({
          meaningId: m.meaningId,
          glosses: m.glosses,
          terms: m.terms
            .filter((t) => t.termId !== termId)
            .map((t) => ({ termId: t.termId, lang: TEXT[t.termId]![0], text: TEXT[t.termId]![1] })),
          hints: m.terms.find((t) => t.termId === termId)!.hints,
          otherSynonyms: [],
        })),
    };
  };
  return {
    start: { termId: T1, lang: 'en', text: 'sample-a' },
    meanings,
    terms: [T1, T2, H1, H2].map((t) => ({
      termId: t,
      lang: TEXT[t]![0],
      text: TEXT[t]![1],
      isCard: TEXT[t]![2],
      awaitingApproval: false,
      version: 2,
      data: data(t),
    })),
    total: 3,
    checks: { common: {}, reviewed: [] },
  };
}
