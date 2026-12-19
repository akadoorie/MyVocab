import type { LangCode, LanguageMap } from '../lang/languages';
import { isUuid } from '../term/identity';
import {
  validateGlosses,
  validateTermFields,
  validateTermMeaningLists,
  type TermIssue,
} from '../term/validate';
import { cleanText } from '../text/normalize';
import {
  CSV_COLUMNS,
  LITERAL_SAME_MARKER,
  MEANING_KEY_MAX,
  REQUIRED_COLUMNS,
  TOPIC_SLUG,
  perLanguageColumn,
  perLanguageColumnOf,
  splitList,
  unguardCell,
  type PerLanguageKind,
} from './columns';
import { CsvSyntaxError, parseCsv } from './rfc4180';

/** A problem found in the file. `row` is the spreadsheet line (header = 1); 0 = the whole file. */
export type CsvIssue = { row: number; column: string; message: string };

/** One row: a term in one meaning (PRD §8.3). */
export type ParsedRow = {
  row: number;
  /** The meaning: a UUID (lowercase) or a label; null = a term row without a meaning. */
  meaning: { id: string } | { label: string } | null;
  lang: LangCode;
  text: string;
  /** Only set when the cell had a value; applies to new terms. */
  card?: boolean;
  /** Only set when the cell had a value: in or out of the sample set (D-038). */
  sample?: boolean;
  /** Only set when the cell had a value; applies to new terms: created awaiting approval. */
  awaiting?: boolean;
  topics: string[];
  /** Only set when the cell had a value (the export writes it). */
  positionInMeaning?: number;
  glosses: Record<LangCode, string>;
  literal: Record<LangCode, string[]>;
  literalSameAsTranslation: LangCode[];
  hints: string[];
  otherSynonyms: string[];
};

export type ParseRowsResult = {
  rows: ParsedRow[];
  errors: CsvIssue[];
  /** File-level notes that don't stop the import (e.g. an empty column of an unknown language). */
  warnings: CsvIssue[];
  dataRowCount: number;
};

export type ParseRowsOptions = {
  /** Known languages (active or not, D-027). */
  languages: LanguageMap;
  /** Admin uploads are limited to 5,000 rows (PRD §8.3); seeding has no limit. */
  maxRows?: number;
};

const KNOWN_COLUMNS = new Set<string>(Object.values(CSV_COLUMNS));
const TRUE_VALUES = new Set(['true', '1', 'yes']);
const FALSE_VALUES = new Set(['false', '0', 'no']);

/** Maps a validation path to its CSV column. */
function columnOf(path: string): string {
  const field = path.replace(/^meanings\[\d+\]\./, '').replace(/\[\d+\]$/, '');
  const [name, lang] = field.split('.');
  if (name === 'literal' || name === 'literalSameAsTranslation')
    return perLanguageColumn('literal', lang ?? '');
  if (name === 'glosses') return perLanguageColumn('gloss', lang ?? '');
  if (name === 'otherSynonyms') return CSV_COLUMNS.otherSynonyms;
  return name ?? field;
}

export function toCsvIssue(row: number, issue: TermIssue): CsvIssue {
  return { row, column: columnOf(issue.path), message: issue.message };
}

function parseFlag(cell: string): boolean | undefined | 'invalid' {
  const v = cell.toLowerCase();
  if (v === '') return undefined;
  if (TRUE_VALUES.has(v)) return true;
  if (FALSE_VALUES.has(v)) return false;
  return 'invalid';
}

/**
 * Parses an import CSV into rows, reporting file-level and row-level errors. Merging (rows of the
 * same term or meaning, and existing data) and its warnings happen in the import planner.
 */
export function parseImportCsv(text: string, opts: ParseRowsOptions): ParseRowsResult {
  const result: ParseRowsResult = { rows: [], errors: [], warnings: [], dataRowCount: 0 };
  let table: string[][];
  try {
    table = parseCsv(text);
  } catch (e) {
    /* c8 ignore next */
    const line = e instanceof CsvSyntaxError ? e.line : 0;
    result.errors.push({ row: line, column: '', message: 'Invalid CSV: unclosed quote' });
    return result;
  }

  const [header, ...body] = table;
  if (!header || header.every((h) => h.trim() === '')) {
    result.errors.push({
      row: 0,
      column: '',
      message: 'The file is empty (a header row is required)',
    });
    return result;
  }

  const columns = header.map((h) => h.trim().toLowerCase());
  const perLanguage = new Map<number, { kind: PerLanguageKind; lang: LangCode }>();
  const seen = new Set<string>();
  columns.forEach((col, i) => {
    if (seen.has(col))
      result.errors.push({ row: 1, column: col, message: `Duplicate column "${col}"` });
    seen.add(col);
    const pl = perLanguageColumnOf(col);
    if (pl) {
      if (!opts.languages[pl.lang]) {
        // An export writes a column for every language of its database, content or not. An empty
        // column of a language this database doesn't have is skipped, so a snapshot restores into a
        // fresh database; one with content is refused.
        const hasContent = body.some((cells) => (cells[i] ?? '').trim() !== '');
        (hasContent ? result.errors : result.warnings).push({
          row: 1,
          column: col,
          message: hasContent
            ? `Unknown language "${pl.lang}" in column "${col}"`
            : `Column "${col}" skipped: language "${pl.lang}" isn't set up here, and the column is empty`,
        });
      } else {
        perLanguage.set(i, pl);
      }
    } else if (!KNOWN_COLUMNS.has(col)) {
      result.errors.push({ row: 1, column: col, message: `Unknown column "${col}"` });
    }
  });
  for (const required of REQUIRED_COLUMNS) {
    if (!columns.includes(required)) {
      result.errors.push({
        row: 1,
        column: required,
        message: `Missing required column "${required}"`,
      });
    }
  }
  if (result.errors.length > 0) return result;

  const dataRows = body
    .map((cells, i) => ({ cells: cells.map((c) => unguardCell(c.trim())), row: i + 2 }))
    .filter(({ cells }) => cells.some((c) => c !== ''));
  result.dataRowCount = dataRows.length;
  if (opts.maxRows !== undefined && dataRows.length > opts.maxRows) {
    result.errors.push({
      row: 0,
      column: '',
      message: `Too many rows: ${dataRows.length} (the limit is ${opts.maxRows})`,
    });
    return result;
  }

  for (const { cells, row } of dataRows) {
    const cell = (name: string) => {
      const i = columns.indexOf(name);
      return i < 0 ? '' : (cells[i] ?? '');
    };
    const errors: CsvIssue[] = [];
    const flag = (name: string) => {
      const v = parseFlag(cell(name));
      if (v === 'invalid') {
        errors.push({ row, column: name, message: 'Use true or false' });
        return undefined;
      }
      return v;
    };
    const card = flag(CSV_COLUMNS.card);
    const sample = flag(CSV_COLUMNS.sample);
    const awaiting = flag(CSV_COLUMNS.awaiting);

    const rawMeaning = cleanText(cell(CSV_COLUMNS.meaning));
    let meaning: ParsedRow['meaning'] = null;
    if (rawMeaning !== '') {
      if (isUuid(rawMeaning.toLowerCase())) meaning = { id: rawMeaning.toLowerCase() };
      else if (rawMeaning.length > MEANING_KEY_MAX) {
        errors.push({
          row,
          column: CSV_COLUMNS.meaning,
          message: `A meaning label must be at most ${MEANING_KEY_MAX} characters`,
        });
      } else meaning = { label: rawMeaning.toLowerCase() };
    }

    let positionInMeaning: number | undefined;
    const pos = cell(CSV_COLUMNS.positionInMeaning);
    if (pos !== '') {
      if (/^\d{1,4}$/.test(pos)) positionInMeaning = Number(pos);
      else
        errors.push({ row, column: CSV_COLUMNS.positionInMeaning, message: 'Use a whole number' });
    }

    const topics = [...new Set(splitList(cell(CSV_COLUMNS.topics)).map((t) => t.toLowerCase()))];
    for (const slug of topics) {
      if (!TOPIC_SLUG.test(slug)) {
        errors.push({ row, column: CSV_COLUMNS.topics, message: `Invalid topic slug "${slug}"` });
      }
    }

    const literalCells: Record<string, string[]> = {};
    const sameAs: string[] = [];
    const glossCells: Record<string, string> = {};
    for (const [i, { kind, lang }] of perLanguage) {
      const value = cells[i] ?? '';
      if (value === '') continue;
      if (kind === 'gloss') glossCells[lang] = value;
      else if (value.toLowerCase() === LITERAL_SAME_MARKER) sameAs.push(lang);
      else literalCells[lang] = splitList(value);
    }

    const fields = validateTermFields(
      {
        lang: cell(CSV_COLUMNS.lang),
        text: cell(CSV_COLUMNS.text),
        literal: literalCells,
        literalSameAsTranslation: sameAs,
      },
      { languages: opts.languages },
    );
    const glosses = validateGlosses(glossCells, { languages: opts.languages });
    const lists = validateTermMeaningLists({
      hints: splitList(cell(CSV_COLUMNS.hints)),
      otherSynonyms: splitList(cell(CSV_COLUMNS.otherSynonyms)),
    });
    errors.push(
      ...[...fields.errors, ...glosses.errors, ...lists.errors].map((issue) =>
        toCsvIssue(row, issue),
      ),
    );
    if (
      meaning === null &&
      (Object.keys(glosses.set).length > 0 ||
        lists.value.hints.length > 0 ||
        lists.value.otherSynonyms.length > 0)
    ) {
      errors.push({
        row,
        column: CSV_COLUMNS.meaning,
        message: 'Glosses, hints and other synonyms need a meaning',
      });
    }
    if (errors.length > 0) {
      result.errors.push(...errors);
      continue;
    }
    result.rows.push({
      row,
      meaning,
      lang: fields.value.lang,
      text: fields.value.text,
      ...(card === undefined ? {} : { card }),
      ...(sample === undefined ? {} : { sample }),
      ...(awaiting === undefined ? {} : { awaiting }),
      topics,
      ...(positionInMeaning === undefined ? {} : { positionInMeaning }),
      glosses: glosses.set,
      literal: fields.value.literal,
      literalSameAsTranslation: fields.value.literalSameAsTranslation,
      hints: lists.value.hints,
      otherSynonyms: lists.value.otherSynonyms,
    });
  }
  return result;
}
