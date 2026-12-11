import type { LangCode } from '../lang/languages';

/** What a practice goes from and into; the same language twice shows glosses (FR-L5). */
export type Direction = { langSource: LangCode; langTarget: LangCode };

/** A direction as stored in the `directions.off` setting, e.g. "ar:en" (D-259). */
export const directionKey = (langSource: LangCode, langTarget: LangCode): string =>
  `${langSource}:${langTarget}`;

/**
 * The directions learners and guests can practise (D-259): both languages active and not turned off.
 * Translations first, then the same-language ones, each in the languages' order (D-258).
 */
export function offeredDirections(
  activeLanguages: readonly LangCode[],
  off: readonly string[],
): Direction[] {
  const all = activeLanguages
    .flatMap((langSource) => activeLanguages.map((langTarget) => ({ langSource, langTarget })))
    .filter((d) => !off.includes(directionKey(d.langSource, d.langTarget)));
  return [
    ...all.filter((d) => d.langSource !== d.langTarget),
    ...all.filter((d) => d.langSource === d.langTarget),
  ];
}

/**
 * The direction a fresh visit starts with. A default language that is no longer active is replaced
 * by the first active one; if that direction is off, the first one that is on is used.
 */
export function resolveDefaultDirection(
  stored: Direction,
  activeLanguages: readonly LangCode[],
  off: readonly string[],
): Direction {
  const first = activeLanguages[0];
  if (first === undefined) throw new Error('No active languages');
  const pick = (code: LangCode) => (activeLanguages.includes(code) ? code : first);
  const picked = { langSource: pick(stored.langSource), langTarget: pick(stored.langTarget) };
  if (!off.includes(directionKey(picked.langSource, picked.langTarget))) return picked;
  return offeredDirections(activeLanguages, off)[0] ?? picked;
}
