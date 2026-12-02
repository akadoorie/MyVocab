import type { LangCode, LanguageMap } from '../lang/languages';
import { emphasisIssue } from '../text/emphasis';
import { isValidLangCode } from '../lang/languages';
import { cleanText, normalize } from '../text/normalize';
import { foreignLetters } from '../text/script';
import { isPlayable } from '../card/strategies';
import { LIST_SEPARATOR, TERM_LIMITS, type TermListName } from './limits';
import { translationCount, type TermData } from './types';

/**
 * The single set of term and meaning rules (PRD §8.1, §10.4), shared by the admin editor, the API
 * and the CSV importer.
 */

export type TermIssueCode =
  | 'REQUIRED'
  | 'TOO_LONG'
  | 'TOO_MANY'
  | 'DUPLICATE'
  | 'INVALID_CHARACTER'
  | 'UNKNOWN_LANGUAGE'
  | 'SAME_LANGUAGE'
  | 'SAME_AS_TRANSLATION'
  | 'NOT_PLAYABLE'
  | 'EMPTY_MEANING'
  | 'MIXED_SCRIPT'
  /** A hint's `**` bold marks aren't in pairs around some text (D-143). */
  | 'BOLD_UNPAIRED';

export type TermIssue = { path: string; code: TermIssueCode; message: string };

export type TermValidationContext = {
  /** Languages that may be used (every known language, active or not, D-027). */
  languages: LanguageMap;
};

function cleanList(
  entries: readonly string[] | undefined,
  list: TermListName,
  path: string,
  errors: TermIssue[],
): string[] {
  const limits = TERM_LIMITS[list];
  const cleaned = (entries ?? []).map(cleanText).filter((e) => e.length > 0);
  const seen = new Set<string>();
  cleaned.forEach((entry, i) => {
    if (entry.length > limits.entryMax) {
      errors.push({
        path: `${path}[${i}]`,
        code: 'TOO_LONG',
        message: `Must be at most ${limits.entryMax} characters`,
      });
    }
    if (entry.includes(LIST_SEPARATOR)) {
      errors.push({
        path: `${path}[${i}]`,
        code: 'INVALID_CHARACTER',
        message: `Entries cannot contain "${LIST_SEPARATOR}"`,
      });
    }
    const key = normalize(entry);
    if (seen.has(key)) {
      errors.push({
        path: `${path}[${i}]`,
        code: 'DUPLICATE',
        message: `Duplicate entry "${entry}"`,
      });
    }
    seen.add(key);
  });
  if (cleaned.length > limits.maxEntries) {
    errors.push({ path, code: 'TOO_MANY', message: `At most ${limits.maxEntries} entries` });
  }
  return cleaned;
}

/** A language code that must be known and other than the term's own language. */
function otherLanguage(
  rawCode: string,
  lang: LangCode,
  path: string,
  ctx: TermValidationContext,
  errors: TermIssue[],
  sameMessage: string,
): LangCode | null {
  const code = rawCode.trim().toLowerCase();
  if (code === lang) {
    errors.push({ path, code: 'SAME_LANGUAGE', message: sameMessage });
    return null;
  }
  if (!isValidLangCode(code) || !ctx.languages[code]) {
    errors.push({ path, code: 'UNKNOWN_LANGUAGE', message: `Unknown language "${code}"` });
    return null;
  }
  return code;
}

// ---------------------------------------------------------------------------------------------
// A term's own fields
// ---------------------------------------------------------------------------------------------

export type TermFieldsInput = {
  lang: string;
  text: string;
  literal?: Record<string, readonly string[]>;
  literalSameAsTranslation?: readonly string[];
};

export type TermFields = {
  lang: LangCode;
  text: string;
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: LangCode[];
};

export function validateTermFields(
  input: TermFieldsInput,
  ctx: TermValidationContext,
): { value: TermFields; errors: TermIssue[] } {
  const errors: TermIssue[] = [];
  const lang = input.lang.trim().toLowerCase();
  if (!ctx.languages[lang]) {
    errors.push({ path: 'lang', code: 'UNKNOWN_LANGUAGE', message: `Unknown language "${lang}"` });
  }
  const text = cleanText(input.text);
  if (text.length === 0 || normalize(text).length === 0) {
    errors.push({ path: 'text', code: 'REQUIRED', message: 'Text is required' });
  } else if (text.length > TERM_LIMITS.textMax) {
    errors.push({
      path: 'text',
      code: 'TOO_LONG',
      message: `Must be at most ${TERM_LIMITS.textMax} characters`,
    });
  }

  const literal: Record<LangCode, string[]> = {};
  for (const [rawCode, entries] of Object.entries(input.literal ?? {})) {
    const path = `literal.${rawCode.trim().toLowerCase()}`;
    const code = otherLanguage(
      rawCode,
      lang,
      path,
      ctx,
      errors,
      'A term cannot have a literal translation into its own language',
    );
    if (!code) continue;
    const cleaned = cleanList(entries, 'literal', path, errors);
    if (cleaned.length > 0) literal[code] = cleaned;
  }

  const sameAs = new Set<LangCode>();
  for (const rawCode of input.literalSameAsTranslation ?? []) {
    const path = `literalSameAsTranslation.${rawCode.trim().toLowerCase()}`;
    const code = otherLanguage(
      rawCode,
      lang,
      path,
      ctx,
      errors,
      'A term cannot have a literal translation into its own language',
    );
    if (!code) continue;
    if (literal[code]) {
      errors.push({
        path,
        code: 'SAME_AS_TRANSLATION',
        message: 'Either a literal translation or "same as the translation", not both',
      });
    }
    sameAs.add(code);
  }
  return {
    value: { lang, text, literal, literalSameAsTranslation: [...sameAs].sort() },
    errors,
  };
}

// ---------------------------------------------------------------------------------------------
// A meaning's glosses, and a term's lists in a meaning
// ---------------------------------------------------------------------------------------------

/**
 * Glosses per language: a text, or `null` / empty to remove it. Returns the cleaned texts to
 * set and the languages to remove.
 */
export function validateGlosses(
  input: Record<string, string | null>,
  ctx: TermValidationContext,
): { set: Record<LangCode, string>; remove: LangCode[]; errors: TermIssue[] } {
  const errors: TermIssue[] = [];
  const set: Record<LangCode, string> = {};
  const remove: LangCode[] = [];
  for (const [rawCode, raw] of Object.entries(input)) {
    const code = rawCode.trim().toLowerCase();
    const path = `glosses.${code}`;
    if (!isValidLangCode(code) || !ctx.languages[code]) {
      errors.push({ path, code: 'UNKNOWN_LANGUAGE', message: `Unknown language "${code}"` });
      continue;
    }
    const text = raw === null ? '' : cleanText(raw);
    if (text.length === 0) {
      remove.push(code);
      continue;
    }
    if (text.length > TERM_LIMITS.glossMax) {
      errors.push({
        path,
        code: 'TOO_LONG',
        message: `Must be at most ${TERM_LIMITS.glossMax} characters`,
      });
    }
    set[code] = text;
  }
  return { set, remove, errors };
}

export function validateTermMeaningLists(input: {
  hints?: readonly string[];
  otherSynonyms?: readonly string[];
}): { value: { hints: string[]; otherSynonyms: string[] }; errors: TermIssue[] } {
  const errors: TermIssue[] = [];
  const hints = cleanList(input.hints, 'hints', 'hints', errors);
  // Bold words in hints (D-143): the marks come in pairs.
  hints.forEach((hint, i) => {
    const message = emphasisIssue(hint);
    if (message) errors.push({ path: `hints[${i}]`, code: 'BOLD_UNPAIRED', message });
  });
  const otherSynonyms = cleanList(input.otherSynonyms, 'otherSynonyms', 'otherSynonyms', errors);
  return { value: { hints, otherSynonyms }, errors };
}

// ---------------------------------------------------------------------------------------------
// The whole term: rules that need its meanings
// ---------------------------------------------------------------------------------------------

/**
 * Rules that span the term and its meanings: blocking errors, and the editor's warnings (never
 * blocking). `activeCodes`: the languages learners can play into.
 */
export function termIssues(
  term: TermData,
  ctx: TermValidationContext & { activeCodes: readonly LangCode[] },
): { errors: TermIssue[]; warnings: TermIssue[] } {
  const errors: TermIssue[] = [];
  const warnings: TermIssue[] = [];

  if (term.meanings.length > TERM_LIMITS.meaningsMax) {
    errors.push({
      path: 'meanings',
      code: 'TOO_MANY',
      message: `At most ${TERM_LIMITS.meaningsMax} meanings`,
    });
  }
  term.meanings.forEach((m, i) => {
    const perLanguage = new Map<LangCode, number>();
    for (const t of m.terms) perLanguage.set(t.lang, (perLanguage.get(t.lang) ?? 0) + 1);
    for (const [code, n] of perLanguage) {
      // The term itself counts in its own language.
      const total = n + (code === term.lang ? 1 : 0);
      if (total > TERM_LIMITS.termsPerLanguageMax) {
        errors.push({
          path: `meanings[${i}].terms.${code}`,
          code: 'TOO_MANY',
          message: `At most ${TERM_LIMITS.termsPerLanguageMax} terms of one language on a meaning`,
        });
      }
    }
    const hasOther =
      m.terms.some((t) => t.lang !== term.lang) ||
      Object.keys(m.glosses).some((code) => code !== term.lang);
    if (!hasOther) {
      warnings.push({
        path: `meanings[${i}]`,
        code: 'EMPTY_MEANING',
        message: 'This meaning has nothing in any other language',
      });
    }
  });

  for (const code of term.literalSameAsTranslation) {
    const n = translationCount(term, code);
    if (n !== 1) {
      errors.push({
        path: `literalSameAsTranslation.${code}`,
        code: 'SAME_AS_TRANSLATION',
        message:
          n === 0
            ? '"Same as the translation" needs a translation in that language'
            : '"Same as the translation" needs exactly one translation in that language',
      });
    }
  }

  for (const target of ctx.activeCodes) {
    if (!isPlayable(term, target)) {
      warnings.push({
        path: target === term.lang ? `glosses.${target}` : `translations.${target}`,
        code: 'NOT_PLAYABLE',
        message:
          target === term.lang
            ? `No gloss (explanation): not playable ${term.lang.toUpperCase()} → ${target.toUpperCase()}`
            : `No translation or gloss (explanation): not playable ${term.lang.toUpperCase()} → ${target.toUpperCase()}`,
      });
    }
  }

  warnings.push(...mixedScriptWarnings(term, ctx.languages));
  return { errors, warnings };
}

function scriptIssue(path: string, text: string, script: string | undefined): TermIssue[] {
  if (!script) return [];
  const letters = foreignLetters(text, script);
  if (letters.length === 0) return [];
  return [
    {
      path,
      code: 'MIXED_SCRIPT',
      message: `Contains letters from another alphabet: ${letters.join(' ')}`,
    },
  ];
}

/**
 * Letters from a different script than the language of the text (PRD FR-A12): the term's text,
 * hints and other synonyms against its language; glosses and literal translations against
 * theirs.
 */
export function mixedScriptWarnings(term: TermData, languages: LanguageMap): TermIssue[] {
  const own = languages[term.lang]?.script;
  const issues: TermIssue[] = [...scriptIssue('text', term.text, own)];
  for (const [code, entries] of Object.entries(term.literal)) {
    const script = languages[code]?.script;
    entries.forEach((e, i) => issues.push(...scriptIssue(`literal.${code}[${i}]`, e, script)));
  }
  term.meanings.forEach((m, mi) => {
    for (const [code, text] of Object.entries(m.glosses)) {
      issues.push(...scriptIssue(`meanings[${mi}].glosses.${code}`, text, languages[code]?.script));
    }
    m.hints.forEach((h, i) => issues.push(...scriptIssue(`meanings[${mi}].hints[${i}]`, h, own)));
    m.otherSynonyms.forEach((s, i) =>
      issues.push(...scriptIssue(`meanings[${mi}].otherSynonyms[${i}]`, s, own)),
    );
  });
  return issues;
}
