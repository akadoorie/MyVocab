import type { LangCode } from '../lang/languages';
import { translationsIn, type TermData, type TermMeaning } from '../term/types';
import type { CardBackKind, CardBackMeaning } from './types';

/**
 * The card back is a strategy (PRD §10.4, Open/Closed): different languages show the translation,
 * the same language shows the explanation. Adding another kind of card back means adding one
 * strategy here.
 */
export interface CardBackStrategy {
  readonly kind: CardBackKind;
  appliesTo(langSource: LangCode, langTarget: LangCode): boolean;
  /** What one meaning shows, or null when it has nothing to show in the target language. */
  meaning(term: TermData, meaning: TermMeaning, langTarget: LangCode): CardBackMeaning | null;
}

export const translationStrategy: CardBackStrategy = {
  kind: 'translation',
  appliesTo: (langSource, langTarget) => langSource !== langTarget,
  meaning: (_term, meaning, langTarget) => {
    const translations = translationsIn(meaning, langTarget);
    const explanation = meaning.explanations[langTarget] ?? null;
    return translations.length === 0 && explanation === null ? null : { translations, explanation };
  },
};

export const explanationStrategy: CardBackStrategy = {
  kind: 'explanation',
  appliesTo: (langSource, langTarget) => langSource === langTarget,
  meaning: (_term, meaning, langTarget) => {
    const explanation = meaning.explanations[langTarget] ?? null;
    return explanation === null ? null : { translations: [], explanation };
  },
};

export const cardBackStrategies: readonly CardBackStrategy[] = [
  translationStrategy,
  explanationStrategy,
];

export function strategyFor(langSource: LangCode, langTarget: LangCode): CardBackStrategy {
  const strategy = cardBackStrategies.find((s) => s.appliesTo(langSource, langTarget));
  /* c8 ignore next */
  if (!strategy) throw new Error(`No card back for ${langSource} → ${langTarget}`);
  return strategy;
}

/**
 * Can this term be played into this language (PRD FR-L40, minus `is_card` and Trash, which the
 * database checks)? Some meaning must have a translation or an explanation in the target language;
 * for the term's own language, an explanation.
 */
export function isPlayable(term: TermData, langTarget: LangCode): boolean {
  const strategy = strategyFor(term.lang, langTarget);
  return term.meanings.some((m) => strategy.meaning(term, m, langTarget) !== null);
}

/** Every language this term can be played into, among the given ones. */
export function playableTargets(term: TermData, langs: readonly LangCode[]): LangCode[] {
  return langs.filter((target) => isPlayable(term, target));
}
