import type { LangCode } from '../lang/languages';
import { normalize } from '../text/normalize';
import { translationCount, type TermData, type TermMeaning } from '../term/types';
import { strategyFor } from './strategies';
import type { CardBackMeaning, CardExtras, ReadyCard } from './types';

export class CardBuildError extends Error {}

/** Exact synonyms (same-language terms on the meaning) first, then other synonyms, without repeats. */
function synonymsOf(term: TermData, meaning: TermMeaning): string[] {
  const out: string[] = [];
  const seen = new Set<string>([normalize(term.text)]);
  const add = (text: string) => {
    const key = normalize(text);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(text);
  };
  for (const t of meaning.terms) if (t.lang === term.lang) add(t.text);
  for (const s of meaning.otherSynonyms) add(s);
  return out;
}

/**
 * Composes one card exactly as the browser shows it (PRD §6.3, FR-L41). It is stored as the ready
 * card and used by the admin preview, so both always match. The source language is the term's.
 */
export function buildCard(term: TermData, langTarget: LangCode): ReadyCard {
  const strategy = strategyFor(term.lang, langTarget);
  const meanings: CardBackMeaning[] = [];
  const extras: CardExtras[] = [];
  for (const m of term.meanings) {
    const shown = strategy.meaning(term, m, langTarget);
    if (!shown) continue;
    meanings.push(shown);
    extras.push({ hints: [...m.hints], synonyms: synonymsOf(term, m) });
  }
  if (meanings.length === 0) {
    throw new CardBuildError(
      `Term ${term.id} has nothing to show for ${term.lang} → ${langTarget}`,
    );
  }

  const translation = strategy.kind === 'translation';
  // "Same as the translation" holds only with exactly one translation in that language (D-133).
  const sameAs =
    translation &&
    term.literalSameAsTranslation.includes(langTarget) &&
    translationCount(term, langTarget) === 1;
  return {
    termId: term.id,
    multipleMeanings: meanings.length > 1,
    front: { text: term.text },
    back: {
      kind: strategy.kind,
      meanings,
      literal: translation && !sameAs ? [...(term.literal[langTarget] ?? [])] : [],
      literalSameAsTranslation: sameAs,
    },
    extras,
  };
}
