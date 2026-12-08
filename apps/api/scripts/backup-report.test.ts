import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReport, tableChanges } from './backup-report';

function snapshot(tables: Record<string, Record<string, unknown>[]>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'backup-report-'));
  mkdirSync(path.join(dir, 'json'));
  for (const [t, rows] of Object.entries(tables))
    writeFileSync(path.join(dir, 'json', `${t}.json`), JSON.stringify(rows));
  const counts = Object.fromEntries(Object.entries(tables).map(([t, r]) => [t, r.length]));
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ tables: counts }));
  return dir;
}

describe('backup report (PRD §7.12)', () => {
  it('counts rows added, edited and deleted by id', () => {
    expect(
      tableChanges(
        [
          { id: 'a', text: 'one' },
          { id: 'b', text: 'two' },
          { id: 'c', text: 'three' },
        ],
        [
          { id: 'a', text: 'one' },
          { id: 'b', text: 'TWO' },
          { id: 'd', text: 'four' },
        ],
      ),
    ).toEqual({ added: 1, edited: 1, deleted: 1 });
  });

  it('builds a content report from the manifest and the previous snapshot; numbers only', () => {
    const previous = snapshot({ terms: [{ id: 't1', text: 'x' }], topics: [{ id: 1 }] });
    const current = snapshot({
      terms: [
        { id: 't1', text: 'y' },
        { id: 't2', text: 'z' },
      ],
      topics: [{ id: 1 }],
    });
    const report = buildReport({
      kind: 'content',
      status: 'ok',
      snapshot: current,
      previous,
      commit: 'abc1234',
      repo: 'someone/content-repo',
      runId: '99',
    });
    expect(report).toEqual({
      kind: 'content',
      status: 'ok',
      repo: 'someone/content-repo',
      runId: '99',
      commit: 'abc1234',
      tables: { terms: 2, topics: 1 },
      changes: { added: 1, edited: 1, deleted: 0 },
    });
    expect(JSON.stringify(report)).not.toContain('"y"');
  });

  it('a first run has no changes; a failed run sends no counts', () => {
    const current = snapshot({ terms: [{ id: 't1' }] });
    expect(
      buildReport({ kind: 'content', status: 'ok', snapshot: current }).changes,
    ).toBeUndefined();
    expect(buildReport({ kind: 'full', status: 'failed', snapshot: current })).toEqual({
      kind: 'full',
      status: 'failed',
    });
  });

  it("carries the job's token expiry when it was checked, even with a failure (D-223)", () => {
    expect(
      buildReport({ kind: 'full', status: 'failed', tokenExpires: '2027-12-01T00:00:00Z' }),
    ).toEqual({ kind: 'full', status: 'failed', tokenExpires: '2027-12-01T00:00:00Z' });
  });
});
