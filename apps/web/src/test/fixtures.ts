import type { HomeResponse, SessionUser } from '@myvocab/contracts';
import { DEFAULT_CARD_LABELS, type CardLabels } from '@myvocab/core';
import type { CardView } from '../features/practice/card-view';

// Synthetic test data only.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A synthetic term id for card number `n`. */
export const termIdOf = id;

export function makeCard(n: number, over: Partial<CardView> = {}): CardView {
  return {
    termId: id(n),
    multipleMeanings: false,
    front: { text: `sample-${n}` },
    back: {
      kind: 'translation',
      meanings: [{ translations: [`מילה-${n}`], gloss: null }],
      literal: [],
      literalSameAsTranslation: false,
    },
    extras: [{ hints: [`Hint for sample ${n}.`], synonyms: [] }],
    direction: { langSource: 'en', langTarget: 'he', sourceDir: 'ltr', targetDir: 'rtl' },
    ...over,
  };
}

/** The Hebrew card labels, as the migrations wrote them (D-229, D-230). */
export const HE_CARD_LABELS: CardLabels = {
  translation: 'תרגום',
  translationAlsoLiteral: 'תרגום\n+ מילולית',
  gloss: 'פירוש',
  literal: 'מילולית',
  synonyms: 'מילים נרדפות',
  noSynonyms: 'אין',
  noHints: 'אין רמז לכרטיסיה הזו',
};

export const META: HomeResponse = {
  languages: [
    {
      code: 'en',
      name: 'English',
      nativeName: 'English',
      nameHe: 'אנגלית',
      dir: 'ltr',
      labels: DEFAULT_CARD_LABELS,
    },
    {
      code: 'he',
      name: 'Hebrew',
      nativeName: 'עברית',
      nameHe: 'עברית',
      dir: 'rtl',
      labels: HE_CARD_LABELS,
    },
  ],
  directions: [
    { langSource: 'en', langTarget: 'he' },
    { langSource: 'he', langTarget: 'en' },
    { langSource: 'en', langTarget: 'en' },
    { langSource: 'he', langTarget: 'he' },
  ],
  topics: [{ id: 1, slug: 'home', name: 'Home', nameHe: 'בית' }],
  defaults: { langSource: 'en', langTarget: 'he', topicId: null, size: 10 },
  sizeOptions: [10, 20, 30, 40, 50],
  guest: { enabled: true, practiceSize: 5 },
  continueSeconds: 10,
  nextSeconds: 10,
  knockMinutes: 2,
  idleExitMinutes: 60,
  maintenance: { enabled: false, message: '' },
  turnstileSiteKey: 'test-site-key',
  saved: { enabled: true },
  user: null,
  registeredUsers: { count: 0, showFrom: 100 },
  direction: { langSource: 'en', langTarget: 'he' },
  counts: { all: 50, sample: 20, saved: null, topics: { '1': 12 } },
};

/** The admin's list of directions between some languages (D-259): all on but the ones in `off`. */
export const directionsOf = (codes: readonly string[], off: readonly string[] = [], cards = 0) =>
  codes.flatMap((langSource) =>
    codes.map((langTarget) => ({
      langSource,
      langTarget,
      isOn: !off.includes(`${langSource}:${langTarget}`),
      cards,
    })),
  );

/** The home data as a given user sees it. */
export function homeFor(user: SessionUser | null, over: Partial<HomeResponse> = {}): HomeResponse {
  return {
    ...META,
    user,
    counts: { ...META.counts, saved: user ? 0 : null },
    ...over,
  };
}
