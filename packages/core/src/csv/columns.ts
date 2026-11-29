import type { LangCode } from '../lang/languages';
import { LIST_SEPARATOR } from '../term/limits';

/**
 * CSV columns (PRD §8.3): one row per term in one meaning. The per-language columns are
 * `explanation_<code>` (the meaning's explanation) and `literal_<code>` (the term's literal
 * translation).
 */
export const CSV_COLUMNS = {
  meaning: 'meaning',
  lang: 'lang',
  text: 'text',
  card: 'card',
  sample: 'sample',
  topics: 'topics',
  /** The order of this term among the meaning's terms in its language (written by the export). */
  positionInMeaning: 'position_in_meaning',
  hints: 'hints',
  otherSynonyms: 'other_synonyms',
} as const;

export const REQUIRED_COLUMNS = [CSV_COLUMNS.meaning, CSV_COLUMNS.lang, CSV_COLUMNS.text] as const;

export type PerLanguageKind = 'explanation' | 'literal';
export const PER_LANGUAGE_KINDS: readonly PerLanguageKind[] = ['explanation', 'literal'];

export function perLanguageColumn(kind: PerLanguageKind, lang: LangCode): string {
  return `${kind}_${lang}`;
}

/** The kind and language of a per-language column, or undefined. */
export function perLanguageColumnOf(
  column: string,
): { kind: PerLanguageKind; lang: string } | undefined {
  for (const kind of PER_LANGUAGE_KINDS) {
    const prefix = `${kind}_`;
    if (column.startsWith(prefix) && column.length > prefix.length) {
      return { kind, lang: column.slice(prefix.length) };
    }
  }
  return undefined;
}

/** In a `literal_<code>` cell: the literal translation is the same as the translation (D-133). */
export const LITERAL_SAME_MARKER = '(same)';

/** A meaning label in a file: any text up to this length (or a meaning's UUID). */
export const MEANING_KEY_MAX = 100;

export const TOPIC_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const CSV_LIST_SEPARATOR = LIST_SEPARATOR;

/** Splits a list cell on `|`, trimming entries and dropping empty ones. */
export function splitList(cell: string): string[] {
  return cell
    .split(CSV_LIST_SEPARATOR)
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
}

export function joinList(entries: readonly string[]): string {
  return entries.join(CSV_LIST_SEPARATOR);
}

/**
 * Spreadsheet safety (PRD §14.4): a cell starting with `=`, `+`, `-` or `@` would be read as a
 * formula, so the export prefixes it with an apostrophe (spreadsheets then show it as text). A cell
 * that starts with an apostrophe gets one too, so `unguardCell` restores every value exactly.
 */
const FORMULA_START = /^[=+\-@']/;

export function guardCell(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

/** Undoes `guardCell`: removes one leading apostrophe that guards a formula-like start. */
export function unguardCell(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}
