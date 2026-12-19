import type { LangCode } from '../lang/languages';
import {
  CSV_COLUMNS,
  LITERAL_SAME_MARKER,
  guardCell,
  joinList,
  perLanguageColumn,
} from './columns';
import { serializeCsv } from './rfc4180';

/** A term as the export writes it: its own fields and its meaning links, in its order. */
export type ExportTerm = {
  lang: LangCode;
  text: string;
  isCard: boolean;
  awaitingApproval: boolean;
  inSampleSet: boolean;
  topics: readonly string[];
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: readonly LangCode[];
  meanings: readonly {
    meaningId: string;
    /** This term's position among the meaning's terms in its language. */
    positionInMeaning: number;
    glosses: Record<LangCode, string>;
    hints: readonly string[];
    otherSynonyms: readonly string[];
  }[];
};

/**
 * Languages for the header: the given order first (e.g. by sort order), then any other language
 * present, alphabetically.
 */
function headerLanguages(terms: readonly ExportTerm[], order: readonly LangCode[]): LangCode[] {
  const present = new Set<LangCode>(order);
  for (const t of terms) {
    for (const lang of Object.keys(t.literal)) present.add(lang);
    for (const lang of t.literalSameAsTranslation) present.add(lang);
    for (const m of t.meanings) for (const lang of Object.keys(m.glosses)) present.add(lang);
  }
  return [...order, ...[...present].filter((l) => !order.includes(l)).sort()];
}

export function csvHeader(langs: readonly LangCode[]): string[] {
  return [
    CSV_COLUMNS.meaning,
    CSV_COLUMNS.lang,
    CSV_COLUMNS.text,
    CSV_COLUMNS.card,
    CSV_COLUMNS.sample,
    CSV_COLUMNS.awaiting,
    CSV_COLUMNS.topics,
    CSV_COLUMNS.positionInMeaning,
    ...langs.map((l) => perLanguageColumn('gloss', l)),
    ...langs.map((l) => perLanguageColumn('literal', l)),
    CSV_COLUMNS.hints,
    CSV_COLUMNS.otherSynonyms,
  ];
}

/**
 * Serializes terms to the import format (PRD §8.3): one row per term in one meaning (a term with no
 * meaning gets one row with an empty `meaning`), UTF-8 with BOM so Excel shows Hebrew, and every
 * cell guarded against formulas. Each meaning's glosses are written on its first row. Importing
 * the result into an empty database reproduces the same content (round-trip guarantee).
 */
export function serializeTermsCsv(
  terms: readonly ExportTerm[],
  languageOrder: readonly LangCode[],
): string {
  const langs = headerLanguages(terms, languageOrder);
  const explained = new Set<string>();
  const rows: string[][] = [];
  for (const t of terms) {
    // Term-level cells (card, sample, awaiting, topics, literal) go on the term's first row only.
    const termCells = (first: boolean) => [
      first ? String(t.isCard) : '',
      first ? String(t.inSampleSet) : '',
      first ? String(t.awaitingApproval) : '',
      first ? joinList(t.topics) : '',
    ];
    const literalCells = (first: boolean) =>
      langs.map((l) => {
        if (!first) return '';
        if (t.literalSameAsTranslation.includes(l)) return LITERAL_SAME_MARKER;
        return joinList(t.literal[l] ?? []);
      });
    if (t.meanings.length === 0) {
      rows.push([
        '',
        t.lang,
        t.text,
        ...termCells(true),
        '',
        ...langs.map(() => ''),
        ...literalCells(true),
        '',
        '',
      ]);
      continue;
    }
    t.meanings.forEach((m, i) => {
      const firstOfMeaning = !explained.has(m.meaningId);
      explained.add(m.meaningId);
      rows.push([
        m.meaningId,
        t.lang,
        t.text,
        ...termCells(i === 0),
        String(m.positionInMeaning),
        ...langs.map((l) => (firstOfMeaning ? (m.glosses[l] ?? '') : '')),
        ...literalCells(i === 0),
        joinList(m.hints),
        joinList(m.otherSynonyms),
      ]);
    });
  }
  return serializeCsv([csvHeader(langs), ...rows.map((r) => r.map(guardCell))], { bom: true });
}
