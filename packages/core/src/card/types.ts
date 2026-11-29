import type { LangCode, TextDir } from '../lang/languages';

/** What the card back shows: a translation (different languages) or an explanation (same language). */
export type CardBackKind = 'translation' | 'explanation';

/** One meaning on the card back, in the target language. */
export type CardBackMeaning = {
  /** The target-language terms on this meaning (translation cards only). */
  translations: string[];
  /** The meaning's explanation in the target language, when written. */
  explanation: string | null;
};

/** The hints area for one meaning, in the term's language. */
export type CardExtras = {
  hints: string[];
  /** Exact synonyms (same-language terms on the meaning) + other synonyms. */
  synonyms: string[];
};

/**
 * One finished card (PRD §6.3, §12.1): stored as a ready card (`term_cards`) and sent to the browser
 * as is. Languages and text directions travel once per response, not per card.
 */
export type ReadyCard = {
  termId: string;
  /** More than one meaning is shown: the "Multiple meanings" badge, and the meanings are numbered. */
  multipleMeanings: boolean;
  front: { text: string };
  back: {
    kind: CardBackKind;
    meanings: CardBackMeaning[];
    /** The term's literal translation into the target language (translation cards only). */
    literal: string[];
    /** The literal translation is the same as the translation: "Translation (also literally)". */
    literalSameAsTranslation: boolean;
  };
  /** One per meaning on the card back, in the same order. */
  extras: CardExtras[];
};

export type LangDir = { lang: LangCode; dir: TextDir };

/** A practice's direction, sent once with its cards. */
export type CardDirection = {
  langSource: LangCode;
  langTarget: LangCode;
  sourceDir: TextDir;
  targetDir: TextDir;
};
