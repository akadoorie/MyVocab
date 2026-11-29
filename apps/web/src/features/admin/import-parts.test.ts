import { parseCsv } from '@myvocab/core';
import { describe, expect, it } from 'vitest';
import { combineReports, PART_MAX_ROWS, splitImport } from './import-parts';

// Synthetic rows only.
const header = 'meaning,lang,text';
const file = (rows: string[]) => [header, ...rows].join('\n');

describe('splitImport (PRD §8.3)', () => {
  it('keeps a file within the limits as one unchanged part', () => {
    const text = file(['m1,en,a', 'm1,he,b']);
    expect(splitImport(text)).toEqual([{ csv: text, rows: [2, 3] }]);
  });

  it('splits a large file, keeping every row of one meaning in the same part', () => {
    const rows: string[] = [];
    for (let i = 0; i < PART_MAX_ROWS + 10; i++) rows.push(`m${Math.floor(i / 3)},en,w${i}`);
    const parts = splitImport(file(rows));
    expect(parts.length).toBe(2);
    const meaningsOf = (csv: string) =>
      new Set(
        parseCsv(csv.replace(/^\uFEFF/, ''))
          .slice(1)
          .map((r) => r[0]),
      );
    const [a, b] = parts.map((p) => meaningsOf(p.csv));
    expect([...a!].filter((m) => b!.has(m))).toEqual([]);
    // Every row once, numbered as in the original file; each part has the header.
    expect(parts.flatMap((p) => p.rows)).toEqual(rows.map((_, i) => i + 2));
    for (const p of parts)
      expect(parseCsv(p.csv.replace(/^\uFEFF/, ''))[0]).toEqual(['meaning', 'lang', 'text']);
  });

  it('combines the reports: totals added up, rows as in the original file', () => {
    const parts = [
      { csv: '', rows: [2, 3] },
      { csv: '', rows: [4, 9] },
    ];
    const base = { dryRun: true, committed: false, warnings: [], skippedConcurrent: 0, batches: 0 };
    const totals = (n: number) => ({
      newTerms: n,
      mergedTerms: 0,
      newMeanings: 0,
      newLinks: 0,
      newExplanations: 0,
      newHints: 0,
      newOtherSynonyms: 0,
      newLiteralEntries: 0,
      newTopics: 0,
      skippedDuplicates: 0,
      sampleSetChanges: 0,
    });
    const combined = combineReports(parts, [
      { ...base, totals: totals(1), errors: [] },
      {
        ...base,
        totals: totals(2),
        errors: [{ row: 3, column: 'card', message: 'Use true or false' }],
      },
    ]);
    expect(combined.totals?.newTerms).toBe(3);
    expect(combined.errors).toEqual([{ row: 9, column: 'card', message: 'Use true or false' }]);
  });
});
