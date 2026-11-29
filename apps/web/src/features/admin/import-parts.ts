import type { ImportReportView } from '@myvocab/contracts';
import { parseCsv, serializeCsv } from '@myvocab/core';

/** Rows and bytes per part: under the server's limits (5,000 rows, 2 MB), with room to spare. */
export const PART_MAX_ROWS = 4000;
export const PART_MAX_BYTES = 1.5 * 1024 * 1024;

export type ImportPart = {
  /** The part as a file: the header, then its rows. */
  csv: string;
  /** For each row of the part (row 2 on), its row number in the original file. */
  rows: number[];
};

/**
 * Splits a large import file into parts the server takes (PRD §8.3): every row of one meaning
 * (same `meaning` cell) stays in the same part, since a meaning label only means one meaning within
 * one file. A file within the limits comes back as one part, unchanged.
 */
export function splitImport(text: string): ImportPart[] {
  const bytes = new TextEncoder().encode(text).length;
  const table = parseCsv(text.replace(/^\uFEFF/, ''));
  const [header, ...body] = table;
  if (!header || (body.length <= PART_MAX_ROWS && bytes <= PART_MAX_BYTES)) {
    return [{ csv: text, rows: body.map((_, i) => i + 2) }];
  }
  const meaningCol = header.findIndex((h) => h.trim().toLowerCase() === 'meaning');
  // Groups of rows in file order, one group per meaning (rows without a meaning stand alone).
  const groups: number[][] = [];
  const byMeaning = new Map<string, number[]>();
  body.forEach((row, i) => {
    const key = meaningCol >= 0 ? (row[meaningCol] ?? '').trim() : '';
    if (!key) return void groups.push([i]);
    const group = byMeaning.get(key);
    if (group) group.push(i);
    else {
      const fresh = [i];
      byMeaning.set(key, fresh);
      groups.push(fresh);
    }
  });
  const size = (i: number) => new TextEncoder().encode((body[i] ?? []).join(',')).length + 2;
  const parts: number[][] = [];
  let current: number[] = [];
  let currentBytes = 0;
  for (const group of groups) {
    const groupBytes = group.reduce((n, i) => n + size(i), 0);
    if (
      current.length > 0 &&
      (current.length + group.length > PART_MAX_ROWS || currentBytes + groupBytes > PART_MAX_BYTES)
    ) {
      parts.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(...group);
    currentBytes += groupBytes;
  }
  if (current.length > 0) parts.push(current);
  return parts.map((indexes) => ({
    csv: serializeCsv([header, ...indexes.map((i) => body[i] ?? [])], { bom: true }),
    rows: indexes.map((i) => i + 2),
  }));
}

/** The parts' reports as one: totals added up, rows numbered as in the original file. */
export function combineReports(parts: ImportPart[], reports: ImportReportView[]): ImportReportView {
  const first = reports[0];
  if (!first) throw new Error('No reports');
  const remap = (part: ImportPart, row: number) => (row >= 2 ? (part.rows[row - 2] ?? row) : row);
  const totals = first.totals ? { ...first.totals } : null;
  for (const r of reports.slice(1)) {
    if (!totals || !r.totals) continue;
    for (const [k, v] of Object.entries(r.totals)) {
      (totals as Record<string, number>)[k] = ((totals as Record<string, number>)[k] ?? 0) + v;
    }
  }
  return {
    ...first,
    committed: reports.every((r) => r.committed),
    totals,
    errors: reports.flatMap((r, i) =>
      r.errors.map((e) => ({ ...e, row: remap(parts[i] as ImportPart, e.row) })),
    ),
    warnings: reports.flatMap((r, i) =>
      r.warnings.map((e) => ({ ...e, row: remap(parts[i] as ImportPart, e.row) })),
    ),
    skippedConcurrent: reports.reduce((n, r) => n + r.skippedConcurrent, 0),
    batches: reports.reduce((n, r) => n + r.batches, 0),
  };
}
