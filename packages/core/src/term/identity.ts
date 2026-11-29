import type { LangCode } from '../lang/languages';
import { normalize } from '../text/normalize';

/**
 * The identity of a term: same language + normalized text (PRD §8.2, §11.1 `ux_terms_identity`).
 * Used for uniqueness checks and CSV merges.
 */
export function termIdentityKey(lang: LangCode, text: string): string {
  return `${lang}${String.fromCharCode(0)}${normalize(text)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** True for a canonical (lowercase) UUID, the id format of terms and meanings. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
