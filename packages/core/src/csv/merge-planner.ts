import type { LangCode, LanguageMap } from '../lang/languages';
import { sameLettersNeed, termIdentityKey, termLettersKey } from '../term/identity';
import { TERM_LIMITS, type TermListName } from '../term/limits';
import type { TermData } from '../term/types';
import { mixedScriptWarnings } from '../term/validate';
import { hasVowels, normalize } from '../text/normalize';
import { CSV_COLUMNS, perLanguageColumn } from './columns';
import { toCsvIssue, type CsvIssue, type ParsedRow } from './parse-rows';

/**
 * Plans an append-only import (PRD §8.3): rows are grouped by term (language + normalized text) and
 * by meaning (UUID or label), merged together and into existing data. Nothing is ever deleted or
 * overwritten; only new terms, meanings, links and entries are added. Rules that need the whole
 * database (e.g. "same as the translation" needs exactly one translation) are checked by the API on
 * the result.
 */

export type ExistingTerm = {
  id: string;
  lang: LangCode;
  text: string;
  topics: readonly string[];
  inSampleSet: boolean;
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: readonly LangCode[];
  /** The term's meaning links, in its order. */
  links: readonly {
    meaningId: string;
    hints: readonly string[];
    otherSynonyms: readonly string[];
  }[];
};

export type ExistingMeaning = { id: string; glosses: Record<LangCode, string> };

export type PlanContext = {
  languages: LanguageMap;
  /** Terms not in Trash, keyed by `termIdentityKey`. */
  existingTerms: ReadonlyMap<string, ExistingTerm>;
  /** Terms not in Trash with the letters of a row, keyed by `termLettersKey` (D-269). */
  sameLetters?: ReadonlyMap<string, readonly { text: string }[]>;
  /** The existing meanings the file names by UUID. */
  existingMeanings: ReadonlyMap<string, ExistingMeaning>;
  knownTopics: ReadonlySet<string>;
  /** The built-in "Other" (D-298): it holds the terms with no topic, so no row may name it. */
  builtinTopics?: ReadonlySet<string>;
  createMissingTopics: boolean;
  /** Topics that can't be together on one term, by slug, both ways (D-046). */
  exclusions?: ReadonlyMap<string, string>;
};

export type TermRef = { existingId: string } | { newKey: string };
export type MeaningRef = { existingId: string } | { newRef: string };

export type PlannedTermCreate = {
  key: string;
  lang: LangCode;
  text: string;
  isCard: boolean;
  /** Created awaiting approval (the `awaiting` column): not practised until an admin approves it. */
  awaitingApproval: boolean;
  inSampleSet: boolean;
  topics: string[];
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: LangCode[];
  rows: number[];
};

export type PlannedTermUpdate = {
  id: string;
  topicsToAdd: string[];
  /** The full merged literal translations and flags (existing first, new appended). */
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: LangCode[];
  /** Set only when the `sample` column changes the term's membership (D-038). */
  inSampleSet?: boolean;
  rows: number[];
  /** False when the file adds nothing to this term's own fields. */
  changed: boolean;
};

export type PlannedMeaningCreate = {
  ref: string;
  /** The UUID given in the file (kept on a round trip), or null for a label (a new UUID). */
  id: string | null;
  glosses: Record<LangCode, string>;
  rows: number[];
};

export type PlannedMeaningUpdate = {
  id: string;
  glossesToSet: Record<LangCode, string>;
  rows: number[];
};

export type PlannedLink = {
  term: TermRef;
  meaning: MeaningRef;
  /** False when the term already has this meaning (its lists may still grow). */
  isNew: boolean;
  /** The full merged lists for this term in this meaning. */
  hints: string[];
  otherSynonyms: string[];
  /** From the file's `position_in_meaning` column, when present. */
  positionInMeaning?: number;
  /** False for an existing link the file adds nothing to. */
  changed: boolean;
  rows: number[];
};

export type ImportTotals = {
  newTerms: number;
  mergedTerms: number;
  newMeanings: number;
  newLinks: number;
  newGlosses: number;
  newHints: number;
  newOtherSynonyms: number;
  newLiteralEntries: number;
  newTopics: number;
  skippedDuplicates: number;
  sampleSetChanges: number;
};

export type ImportPlan = {
  termCreates: PlannedTermCreate[];
  termUpdates: PlannedTermUpdate[];
  meaningCreates: PlannedMeaningCreate[];
  meaningUpdates: PlannedMeaningUpdate[];
  /** In file order: new links get their positions in this order (after the existing ones). */
  links: PlannedLink[];
  newTopics: string[];
  totals: ImportTotals;
  errors: CsvIssue[];
  warnings: CsvIssue[];
};

type Counts = { added: number; skipped: number };

function appendUnique(target: string[], incoming: readonly string[], counts: Counts): void {
  const seen = new Set(target.map(normalize));
  for (const entry of incoming) {
    const key = normalize(entry);
    if (seen.has(key)) counts.skipped++;
    else {
      seen.add(key);
      target.push(entry);
      counts.added++;
    }
  }
}

const meaningKeyOf = (m: NonNullable<ParsedRow['meaning']>) =>
  'id' in m ? `id:${m.id}` : `label:${m.label}`;

type TermState = {
  key: string;
  existing?: ExistingTerm;
  rows: ParsedRow[];
  topics: Set<string>;
  topicsToAdd: string[];
  literal: Record<LangCode, string[]>;
  sameAs: Set<LangCode>;
  literalCounts: Counts;
};

type MeaningState = {
  key: string;
  existing?: ExistingMeaning;
  givenId: string | null;
  glosses: Record<LangCode, { text: string; row: number }>;
  rows: number[];
};

type LinkState = {
  term: TermState;
  meaning: MeaningState;
  isNew: boolean;
  hints: string[];
  otherSynonyms: string[];
  positionInMeaning?: number;
  counts: { hints: Counts; otherSynonyms: Counts };
  rows: number[];
};

export function planImport(rows: readonly ParsedRow[], ctx: PlanContext): ImportPlan {
  const plan: ImportPlan = {
    termCreates: [],
    termUpdates: [],
    meaningCreates: [],
    meaningUpdates: [],
    links: [],
    newTopics: [],
    totals: {
      newTerms: 0,
      mergedTerms: 0,
      newMeanings: 0,
      newLinks: 0,
      newGlosses: 0,
      newHints: 0,
      newOtherSynonyms: 0,
      newLiteralEntries: 0,
      newTopics: 0,
      skippedDuplicates: 0,
      sampleSetChanges: 0,
    },
    errors: [],
    warnings: [],
  };
  const newTopics = new Set<string>();
  const terms = new Map<string, TermState>();
  const meanings = new Map<string, MeaningState>();
  const links = new Map<string, LinkState>();

  for (const row of rows) {
    // ── the term ──
    const key = termIdentityKey(row.lang, row.text);
    let term = terms.get(key);
    if (!term) {
      const existing = ctx.existingTerms.get(key);
      term = {
        key,
        ...(existing ? { existing } : {}),
        rows: [],
        topics: new Set(existing?.topics ?? []),
        topicsToAdd: [],
        literal: Object.fromEntries(
          Object.entries(existing?.literal ?? {}).map(([k, v]) => [k, [...v]]),
        ),
        sameAs: new Set(existing?.literalSameAsTranslation ?? []),
        literalCounts: { added: 0, skipped: 0 },
      };
      terms.set(key, term);
    }
    term.rows.push(row);
    for (const [lang, entries] of Object.entries(row.literal)) {
      appendUnique((term.literal[lang] ??= []), entries, term.literalCounts);
    }
    for (const lang of row.literalSameAsTranslation) term.sameAs.add(lang);
    for (const slug of row.topics) {
      if (ctx.builtinTopics?.has(slug)) {
        plan.errors.push({
          row: row.row,
          column: CSV_COLUMNS.topics,
          message: `"${slug}" fills itself with the terms that have no topic: leave it out`,
        });
        continue;
      }
      if (!ctx.knownTopics.has(slug)) {
        if (!ctx.createMissingTopics) {
          plan.errors.push({
            row: row.row,
            column: CSV_COLUMNS.topics,
            message: `Unknown topic "${slug}" (tick "Create missing topics" to add it)`,
          });
          continue;
        }
        newTopics.add(slug);
      }
      if (!term.topics.has(slug)) {
        term.topics.add(slug);
        term.topicsToAdd.push(slug);
      }
    }
    if (!row.meaning) continue;

    // ── the meaning ──
    const mKey = meaningKeyOf(row.meaning);
    let meaning = meanings.get(mKey);
    if (!meaning) {
      const givenId = 'id' in row.meaning ? row.meaning.id : null;
      const existing = givenId ? ctx.existingMeanings.get(givenId) : undefined;
      meaning = {
        key: mKey,
        ...(existing ? { existing } : {}),
        givenId,
        glosses: {},
        rows: [],
      };
      meanings.set(mKey, meaning);
    }
    meaning.rows.push(row.row);
    for (const [lang, text] of Object.entries(row.glosses)) {
      const earlier = meaning.glosses[lang];
      if (earlier && normalize(earlier.text) !== normalize(text)) {
        plan.errors.push({
          row: row.row,
          column: perLanguageColumn('gloss', lang),
          message: `Differs from the gloss on row ${earlier.row} for the same meaning`,
        });
      } else if (!earlier) {
        meaning.glosses[lang] = { text, row: row.row };
      }
    }

    // ── the term in this meaning ──
    const linkKey = `${key}\u0001${mKey}`;
    let link = links.get(linkKey);
    if (!link) {
      const existingLink =
        meaning.existing && term.existing
          ? term.existing.links.find((l) => l.meaningId === meaning.existing?.id)
          : undefined;
      link = {
        term,
        meaning,
        isNew: !existingLink,
        hints: [...(existingLink?.hints ?? [])],
        otherSynonyms: [...(existingLink?.otherSynonyms ?? [])],
        counts: { hints: { added: 0, skipped: 0 }, otherSynonyms: { added: 0, skipped: 0 } },
        rows: [],
      };
      links.set(linkKey, link);
    }
    link.rows.push(row.row);
    if (row.positionInMeaning !== undefined) link.positionInMeaning = row.positionInMeaning;
    appendUnique(link.hints, row.hints, link.counts.hints);
    appendUnique(link.otherSynonyms, row.otherSynonyms, link.counts.otherSynonyms);
  }

  const limitError = (row: number, column: string, list: TermListName, length: number) => {
    const max = TERM_LIMITS[list].maxEntries;
    if (length > max) {
      plan.errors.push({
        row,
        column,
        message: `Too many entries after merging (${length}; the limit is ${max})`,
      });
    }
  };

  // ── terms ──
  for (const term of terms.values()) {
    const first = term.rows[0] as ParsedRow;
    const last = term.rows[term.rows.length - 1] as ParsedRow;
    for (const lang of term.sameAs) {
      if (term.literal[lang]?.length) {
        plan.errors.push({
          row: last.row,
          column: perLanguageColumn('literal', lang),
          message: `Either a literal translation or "(same)", not both`,
        });
      }
    }
    for (const [lang, entries] of Object.entries(term.literal)) {
      limitError(last.row, perLanguageColumn('literal', lang), 'literal', entries.length);
    }
    for (const [a, b] of ctx.exclusions ?? []) {
      if (a < b && term.topics.has(a) && term.topics.has(b)) {
        plan.errors.push({
          row: last.row,
          column: CSV_COLUMNS.topics,
          message: `A term can't be in both "${a}" and "${b}"`,
        });
      }
    }
    const linkCount =
      (term.existing?.links.length ?? 0) +
      [...links.values()].filter((l) => l.term === term && l.isNew).length;
    if (linkCount > TERM_LIMITS.meaningsMax) {
      plan.errors.push({
        row: last.row,
        column: CSV_COLUMNS.meaning,
        message: `A term can have at most ${TERM_LIMITS.meaningsMax} meanings`,
      });
    }

    const sample = term.rows.findLast((r) => r.sample !== undefined)?.sample;
    const sameAs = [...term.sameAs].sort();
    plan.totals.newLiteralEntries += term.literalCounts.added;
    plan.totals.skippedDuplicates += term.literalCounts.skipped;
    if (term.existing) {
      const sampleChange =
        sample !== undefined && sample !== term.existing.inSampleSet ? sample : undefined;
      const sameAsAdded = sameAs.length > term.existing.literalSameAsTranslation.length;
      plan.totals.mergedTerms++;
      if (sampleChange !== undefined) plan.totals.sampleSetChanges++;
      plan.termUpdates.push({
        id: term.existing.id,
        topicsToAdd: term.topicsToAdd,
        literal: term.literal,
        literalSameAsTranslation: sameAs,
        ...(sampleChange === undefined ? {} : { inSampleSet: sampleChange }),
        rows: term.rows.map((r) => r.row),
        changed:
          term.topicsToAdd.length > 0 ||
          term.literalCounts.added > 0 ||
          sameAsAdded ||
          sampleChange !== undefined,
      });
    } else {
      plan.totals.newTerms++;
      plan.termCreates.push({
        key: term.key,
        lang: first.lang,
        text: first.text,
        isCard: term.rows.find((r) => r.card !== undefined)?.card ?? true,
        awaitingApproval: term.rows.find((r) => r.awaiting !== undefined)?.awaiting ?? false,
        inSampleSet: sample ?? false,
        topics: [...term.topics],
        literal: term.literal,
        literalSameAsTranslation: sameAs,
        rows: term.rows.map((r) => r.row),
      });
    }
  }

  // ── meanings ──
  for (const meaning of meanings.values()) {
    const glosses = Object.fromEntries(
      Object.entries(meaning.glosses).map(([lang, e]) => [lang, e.text]),
    );
    if (meaning.existing) {
      const toSet: Record<LangCode, string> = {};
      for (const [lang, text] of Object.entries(glosses)) {
        const current = meaning.existing.glosses[lang];
        if (current === undefined) toSet[lang] = text;
        else if (normalize(current) !== normalize(text)) {
          plan.warnings.push({
            row: meaning.glosses[lang]?.row ?? 0,
            column: perLanguageColumn('gloss', lang),
            message: 'The meaning already has a different gloss; it is kept',
          });
        }
      }
      plan.totals.newGlosses += Object.keys(toSet).length;
      if (Object.keys(toSet).length > 0) {
        plan.meaningUpdates.push({
          id: meaning.existing.id,
          glossesToSet: toSet,
          rows: meaning.rows,
        });
      }
    } else {
      plan.totals.newMeanings++;
      plan.totals.newGlosses += Object.keys(glosses).length;
      plan.meaningCreates.push({
        ref: meaning.key,
        id: meaning.givenId,
        glosses,
        rows: meaning.rows,
      });
    }
  }

  // ── links ──
  for (const link of links.values()) {
    const last = link.rows[link.rows.length - 1] ?? 0;
    limitError(last, CSV_COLUMNS.hints, 'hints', link.hints.length);
    limitError(last, CSV_COLUMNS.otherSynonyms, 'otherSynonyms', link.otherSynonyms.length);
    if (link.isNew) plan.totals.newLinks++;
    plan.totals.newHints += link.counts.hints.added;
    plan.totals.newOtherSynonyms += link.counts.otherSynonyms.added;
    plan.totals.skippedDuplicates += link.counts.hints.skipped + link.counts.otherSynonyms.skipped;
    plan.links.push({
      term: link.term.existing ? { existingId: link.term.existing.id } : { newKey: link.term.key },
      meaning: link.meaning.existing
        ? { existingId: link.meaning.existing.id }
        : { newRef: link.meaning.key },
      isNew: link.isNew,
      hints: link.hints,
      otherSynonyms: link.otherSynonyms,
      ...(link.positionInMeaning === undefined
        ? {}
        : { positionInMeaning: link.positionInMeaning }),
      changed: link.isNew || link.counts.hints.added > 0 || link.counts.otherSynonyms.added > 0,
      rows: link.rows,
    });
  }

  // ── the same-letters rule (D-269): a new term against the other terms with its letters ──
  const byLetters = new Map<string, TermState[]>();
  for (const term of terms.values()) {
    const first = term.rows[0] as ParsedRow;
    const lKey = termLettersKey(first.lang, first.text);
    byLetters.set(lKey, [...(byLetters.get(lKey) ?? []), term]);
  }
  for (const [lKey, group] of byLetters) {
    const existing = (ctx.sameLetters?.get(lKey) ?? []).filter(
      (e) => !group.some((t) => t.existing && termIdentityKey(t.existing.lang, e.text) === t.key),
    );
    for (const term of group) {
      if (term.existing) continue;
      const first = term.rows[0] as ParsedRow;
      const others = [
        ...existing,
        ...group.filter((t) => t !== term).map((t) => ({ text: (t.rows[0] as ParsedRow).text })),
      ];
      const need = sameLettersNeed(first.text, others);
      if (!need) continue;
      // Each name keeps its own direction, so a Hebrew name doesn't scramble the sentence.
      const quote = (text: string) => `"\u2068${text}\u2069"`;
      const names = others.map((o) => quote(o.text)).join(', ');
      plan.errors.push({
        row: first.row,
        column: CSV_COLUMNS.text,
        message:
          need === 'vowels-here'
            ? `Same letters as ${names}, which ${others.length > 1 ? 'have' : 'has'} vowels: write this term with vowels too`
            : `${others.filter((o) => !hasVowels(o.text)).map((o) => quote(o.text))[0] ?? names} has the same letters without vowels: add vowels to it first`,
      });
    }
  }

  // ── warnings: mixed scripts, per term, on what the file brings ──
  for (const term of terms.values()) {
    const first = term.rows[0] as ParsedRow;
    const termLinks = [...links.values()].filter((l) => l.term === term);
    const data: TermData = {
      id: term.existing?.id ?? term.key,
      lang: first.lang,
      text: first.text,
      literal: term.literal,
      literalSameAsTranslation: [...term.sameAs],
      meanings: termLinks.map((l) => ({
        meaningId: l.meaning.key,
        glosses: Object.fromEntries(
          Object.entries(l.meaning.glosses).map(([lang, e]) => [lang, e.text]),
        ),
        terms: [],
        hints: l.hints,
        otherSynonyms: l.otherSynonyms,
      })),
    };
    plan.warnings.push(
      ...mixedScriptWarnings(data, ctx.languages).map((w) => toCsvIssue(first.row, w)),
    );
  }

  plan.newTopics = [...newTopics];
  plan.totals.newTopics = newTopics.size;
  return plan;
}
