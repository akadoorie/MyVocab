import {
  parseImportCsv,
  planImport,
  serializeTermsCsv,
  toLanguageMap,
  type ExportTerm,
} from '@myvocab/core';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseArgs, runConvert } from './convert-to-meanings';
import { convert, parseOldCsv, renderReport, type FlagKind } from './lib/convert-meanings';
import { repoRoot } from './lib/wrangler-config';

// Synthetic words only (PRD §14.2): the converter never sees real vocabulary in tests.
const HEADER =
  'lang,text,multiple_meanings,topics,translation_meaning_en,translation_meaning_he,translation_parallel_en,translation_parallel_he,translation_literal_en,translation_literal_he,explanation,synonyms,hints,status,sample';
const old = (...rows: string[]) => parseOldCsv([HEADER, ...rows].join('\n'), 'old.csv');
let counter = 0;
const ids = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
const run = (...rows: string[]) => convert(old(...rows), ids);
const term = (terms: ExportTerm[], lang: string, text: string) => {
  const t = terms.find((x) => x.lang === lang && x.text === text);
  if (!t) throw new Error(`no term ${lang} ${text}`);
  return t;
};
const kinds = (flags: { kind: FlagKind }[]) => flags.map((f) => f.kind);
/** The other terms on a term's meanings, per meaning: "lang:text". */
const partners = (terms: ExportTerm[], t: ExportTerm) =>
  t.meanings.map((m) =>
    terms
      .filter((x) => x !== t && x.meanings.some((xm) => xm.meaningId === m.meaningId))
      .map((x) => `${x.lang}:${x.text}`)
      .sort(),
  );

describe('convert (phase 7)', () => {
  it('a plain word: one meaning with its explanation; the translation becomes a term with Card: No', () => {
    const { terms, report } = run(
      'en,syn-plain,false,home,,מילה-א,,,,,A synthetic explanation,syn-alt,A hint.,published,true',
    );
    const plain = term(terms, 'en', 'syn-plain');
    expect(plain).toMatchObject({ isCard: true, inSampleSet: true, topics: ['home'] });
    expect(plain.meanings).toEqual([
      expect.objectContaining({
        explanations: { en: 'A synthetic explanation' },
        hints: ['A hint.'],
        otherSynonyms: ['syn-alt'],
      }),
    ]);
    expect(term(terms, 'he', 'מילה-א')).toMatchObject({
      isCard: false,
      inSampleSet: false,
      topics: [],
    });
    expect(partners(terms, plain)).toEqual([['he:מילה-א']]);
    expect(report).toMatchObject({ items: 1, meanings: 1, newTerms: 1, links: 2, blocking: 0 });
  });

  it('items that list each other share one meaning, with both explanations', () => {
    const { terms, report } = run(
      'en,syn-cat,false,,,חתול-סינתטי,,,,,An English explanation,,,published,true',
      'he,חתול-סינתטי,false,,syn-cat,,,,,,הסבר בעברית,,,published,true',
    );
    const cat = term(terms, 'en', 'syn-cat');
    expect(cat.meanings).toHaveLength(1);
    expect(cat.meanings[0]?.explanations).toEqual({
      en: 'An English explanation',
      he: 'הסבר בעברית',
    });
    expect(term(terms, 'he', 'חתול-סינתטי').meanings[0]?.meaningId).toBe(
      cat.meanings[0]?.meaningId,
    );
    expect(report).toMatchObject({ meanings: 1, merged: 1, newTerms: 0 });
  });

  it('a parallel is the translation; the meaning entries become that language’s explanation', () => {
    const { terms } = run(
      'en,syn-idiom,false,,,משמעות-סינתטית,,מקבילה-סינתטית,,=parallel,What it means,,,published,true',
    );
    const idiom = term(terms, 'en', 'syn-idiom');
    expect(partners(terms, idiom)).toEqual([['he:מקבילה-סינתטית']]);
    expect(idiom.meanings[0]?.explanations).toEqual({ en: 'What it means', he: 'משמעות-סינתטית' });
    // "=parallel" becomes "same as the translation" (one translation).
    expect(idiom).toMatchObject({ literal: {}, literalSameAsTranslation: ['he'] });
  });

  it('several meanings: matched in order when the counts agree, else on meaning 1 (both flagged)', () => {
    const { terms, report } = run(
      'en,syn-two,true,,,תרגום-1|תרגום-2,,,,,First|Second,,,published,true',
      'en,syn-odd,true,,,תרגום-3,,,,,First|Second,,,published,true',
    );
    expect(partners(terms, term(terms, 'en', 'syn-two'))).toEqual([['he:תרגום-1'], ['he:תרגום-2']]);
    expect(partners(terms, term(terms, 'en', 'syn-odd'))).toEqual([['he:תרגום-3'], []]);
    expect(kinds(report.flags)).toEqual(['aligned_by_order', 'attached_to_first']);
  });

  it('a one-way listing joins the other item’s only meaning (flagged)', () => {
    const { terms, report } = run(
      'en,syn-oneway,false,,,מילה-ב,,,,,English,,,published,true',
      'he,מילה-ב,false,,syn-else,,,,,,עברית,,,published,true',
    );
    const t = term(terms, 'en', 'syn-oneway');
    expect(t.meanings).toHaveLength(1);
    expect(partners(terms, t)).toEqual([['en:syn-else', 'he:מילה-ב']]);
    expect(kinds(report.flags)).toContain('joined_one_way');
  });

  it('never merges two meanings of one term: the other item is linked as an extra meaning (flagged)', () => {
    const { terms, report } = run(
      'en,syn-double,true,,,מילה-ג|מילה-ג,,,,,First|Second,,,published,true',
      'he,מילה-ג,false,,syn-double,,,,,,עברית,,,published,true',
    );
    const double = term(terms, 'en', 'syn-double');
    expect(double.meanings).toHaveLength(2);
    expect(partners(terms, double)).toEqual([['he:מילה-ג'], ['he:מילה-ג']]);
    // The Hebrew item keeps its own meaning first, then the extra one.
    const he = term(terms, 'he', 'מילה-ג');
    expect(he.meanings.map((m) => m.explanations.he ?? null)).toEqual(['עברית', null]);
    expect(kinds(report.flags)).toContain('kept_apart');
  });

  it('keeps an item’s own meaning order when one of them is shared with an earlier item', () => {
    const { terms } = run(
      'he,מילה-ד,false,,syn-order,,,,,,עברית,,,published,true',
      'en,syn-order,true,,,אחר-סינתטי|מילה-ד,,,,,First|Second,,,published,true',
    );
    const t = term(terms, 'en', 'syn-order');
    expect(t.meanings.map((m) => m.explanations.en)).toEqual(['First', 'Second']);
  });

  it('"same as the translation" with more than one translation is blocking', () => {
    const { report } = run(
      'en,syn-blocked,false,,,,,א-סינתטי|ב-סינתטי,,=parallel,One meaning,,,published,true',
    );
    expect(report.blocking).toBe(1);
    expect(kinds(report.flags)).toEqual(['same_as_translation_invalid']);
  });

  it('strips a trailing "(…)" from a translation, flags lists to place and a wrong multiple-meanings flag', () => {
    const { terms, report } = run(
      'en,syn-paren,false,,,מילה-ה (הסבר),,,,,One,,,published,true',
      'en,syn-lists,false,,,ו-סינתטי|ז-סינתטי,,,,,First|Second,syn-alt,A hint.,draft,false',
    );
    expect(terms.some((t) => t.text === 'מילה-ה')).toBe(true);
    expect(term(terms, 'en', 'syn-lists')).toMatchObject({ isCard: false, inSampleSet: false });
    expect(kinds(report.flags).sort()).toEqual(
      ['aligned_by_order', 'lists_to_place', 'multiple_meanings_mismatch', 'paren_stripped'].sort(),
    );
  });

  it('does not repeat a synonym that is already a term on the meaning', () => {
    const { terms } = run(
      'en,syn-big,false,,,גדול-סינתטי,,,,,Large,SYN-LARGE|syn-huge,,published,true',
      'en,syn-large,false,,,גדול-סינתטי,,,,,Large,,,published,true',
      'he,גדול-סינתטי,false,,syn-big|syn-large,,,,,,גדול,,,published,true',
    );
    expect(term(terms, 'en', 'syn-big').meanings[0]?.otherSynonyms).toEqual(['syn-huge']);
  });

  it('refuses a file that is already in the new format', () => {
    const converted = serializeTermsCsv(
      run('en,syn-new,false,,,מילה-יא,,,,,One,,,published,true').terms,
      ['en', 'he'],
    );
    expect(() => parseOldCsv(converted, 'new.csv')).toThrow(
      /already in the terms-and-meanings format/,
    );
  });

  it('skips a duplicate row (reported)', () => {
    const { report } = run(
      'en,syn-dup,false,,,מילה-ח,,,,,One,,,published,true',
      'en,SYN-DUP,false,,,מילה-ט,,,,,Two,,,published,true',
    );
    expect(report.items).toBe(1);
    expect(kinds(report.flags)).toEqual(['duplicate_item']);
  });

  it('writes a file the importer accepts as it is (parser and planner, empty database)', () => {
    const { terms } = run(
      'en,syn-cat,false,home,,חתול-סינתטי|ח-חדש,,,,,An English explanation,syn-alt,A hint.,published,true',
      'he,חתול-סינתטי,false,,syn-cat,,,,,,הסבר בעברית,,רמז.,published,true',
      'en,syn-two,true,,,תרגום-1|תרגום-2,,,,,First|Second,,,published,false',
      'en,syn-idiom,false,,,משמעות-סינתטית,,מקבילה-סינתטית,,=parallel,What it means,,,published,true',
    );
    const csv = serializeTermsCsv(terms, ['en', 'he']);
    const languages = toLanguageMap([
      { code: 'en', dir: 'ltr', script: 'Latn' },
      { code: 'he', dir: 'rtl', script: 'Hebr' },
    ]);
    const parsed = parseImportCsv(csv, { languages });
    expect(parsed.errors).toEqual([]);
    const plan = planImport(parsed.rows, {
      languages,
      existingTerms: new Map(),
      existingMeanings: new Map(),
      knownTopics: new Set(['home']),
      createMissingTopics: false,
    });
    expect(plan.errors).toEqual([]);
    expect(plan.totals).toMatchObject({ newTerms: terms.length, newMeanings: 4 });
    // The meaning ids are kept: importing the same file again merges into the same meanings.
    expect(plan.meaningCreates.every((m) => m.id !== null)).toBe(true);
  });

  it('the review lists each flag with its term and old row', () => {
    const { terms, report } = run(
      'en,syn-two,true,,,תרגום-1|תרגום-2,,,,,First|Second,,,published,true',
    );
    const md = renderReport(report, terms, { inputs: ['old.csv'], date: '2026-11-29' });
    expect(md).toContain('## Translations matched to meanings in order (1)');
    expect(md).toContain('**en · syn-two** (old.csv:2)');
    expect(md).toMatch(/Meaning 2 \(id [0-9a-f]{8}\): en: Second/);
    expect(md).toContain('Other terms: he: תרגום-2');
  });
});

describe('pnpm db:convert-meanings', () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'myvocab-convert-'));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));

  it('reads several files and writes the CSV and the review outside the repository', () => {
    const a = path.join(temp, 'a.csv');
    const b = path.join(temp, 'b.csv');
    writeFileSync(a, [HEADER, 'en,syn-a,false,,,מילה-י,,,,,One,,,published,true'].join('\n'));
    writeFileSync(b, [HEADER, 'he,מילה-י,false,,syn-a,,,,,,אחת,,,published,true'].join('\n'));
    const out = path.join(temp, 'out');
    const { csvPath, reportPath, report } = runConvert(
      parseArgs(['--in', a, '--in', b, '--out', out, '--name', 'test']),
    );
    expect(report).toMatchObject({ items: 2, meanings: 1 });
    expect(readFileSync(csvPath, 'utf8')).toContain('syn-a');
    expect(readFileSync(reportPath, 'utf8')).toContain('Items read | 2');
  });

  it('refuses to write inside the public repository', () => {
    const a = path.join(temp, 'a.csv');
    expect(() =>
      runConvert(parseArgs(['--in', a, '--out', path.join(repoRoot, 'exports')])),
    ).toThrow(/never write it inside this repository/);
    expect(() => parseArgs([])).toThrow(/--in/);
  });
});
