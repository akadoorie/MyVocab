/**
 * pnpm backup:restore-test <snapshot dir>
 *
 * The monthly restore test of the backup workflow (PRD §7.12): loads a snapshot's sqlite/schema.sql
 * and sqlite/data.sql into a new, empty local D1 database (the same steps as a real restore, see the
 * runbook), checks it (quick_check, and every link between tables) and compares every table's rows
 * with the snapshot's manifest.
 * Prints table names and counts only; exits non-zero on any difference.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apiDir, DB_NAME, writeConfigCopy } from './lib/wrangler-config';

function wrangler(config: string, args: string[]): string {
  const result = spawnSync(
    'pnpm',
    ['exec', 'wrangler', 'd1', 'execute', DB_NAME, '--local', '--config', config, ...args],
    { cwd: apiDir, encoding: 'utf8', shell: process.platform === 'win32' },
  );
  if (result.status !== 0) {
    console.error((result.stderr + result.stdout).slice(-1500));
    throw new Error(`wrangler d1 execute failed (${args[0]})`);
  }
  return result.stdout;
}

/** Every statement's rows from a JSON answer (`wrangler d1 execute --json`). */
function allRows<T>(stdout: string): T[] {
  const start = stdout.indexOf('[');
  const answer = JSON.parse(stdout.slice(start)) as { results: T[] }[];
  return answer.flatMap((a) => a.results ?? []);
}
const rows = allRows;

export function restoreTest(snapshot: string): { ok: boolean; problems: string[] } {
  const manifest = JSON.parse(readFileSync(path.join(snapshot, 'manifest.json'), 'utf8')) as {
    tables: Record<string, number>;
  };
  const dir = mkdtempSync(path.join(tmpdir(), 'restore-test-'));
  try {
    const config = writeConfigCopy({ remote: false, dir });
    wrangler(config, ['--file', path.join(snapshot, 'sqlite', 'schema.sql'), '--yes']);
    wrangler(config, ['--file', path.join(snapshot, 'sqlite', 'data.sql'), '--yes']);
    // Queries go through a file: a --command with spaces doesn't survive the Windows shell.
    const query = (name: string, statement: string) => {
      const file = path.join(dir, `${name}.sql`);
      writeFileSync(file, statement);
      return wrangler(config, ['--file', file, '--json', '--yes']);
    };
    const problems: string[] = [];
    // D1 allows quick_check (not integrity_check) and foreign_key_check (no rows = every link holds).
    const quick = rows<{ quick_check: string }>(query('quick', 'PRAGMA quick_check;'));
    if (quick[0]?.quick_check !== 'ok') problems.push('quick check failed');
    const broken = rows<Record<string, unknown>>(query('links', 'PRAGMA foreign_key_check;'));
    if (broken.length > 0) problems.push(`${broken.length} broken links between tables`);
    const tables = Object.keys(manifest.tables);
    // One statement per table (D1 limits how many SELECTs a UNION may join); one answer each.
    const sqlCount = tables
      .map(
        (t) => `SELECT '${t.replace(/'/g, '')}' AS t, count(*) AS n FROM "${t.replace(/"/g, '')}";`,
      )
      .join('\n');
    const counts = new Map(
      allRows<{ t: string; n: number }>(query('counts', sqlCount)).map((r) => [r.t, r.n]),
    );
    for (const t of tables) {
      const expected = manifest.tables[t]!;
      const got = counts.get(t);
      console.log(`${t}: ${got ?? '–'} of ${expected}`);
      if (got !== expected) problems.push(`${t}: ${got ?? 'missing'} rows, expected ${expected}`);
    }
    return { ok: problems.length === 0, problems };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('scripts', 'restore-test.ts'));
if (isMain) {
  const snapshot = process.argv[2];
  if (!snapshot) {
    console.error('Usage: pnpm backup:restore-test <snapshot dir>');
    process.exitCode = 1;
  } else {
    try {
      const result = restoreTest(path.resolve(snapshot));
      for (const p of result.problems) console.error(p);
      console.log(result.ok ? 'Restore test passed.' : 'Restore test FAILED.');
      if (!result.ok) process.exitCode = 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    }
  }
}
