/**
 * pnpm db:export [--local] [--content-only | --no-personal-data] [--out <path>]   (PRD §8.6)
 *
 * Never behind an HTTP endpoint.
 * - Full export (production by default, `--local` for the development database) into
 *   exports/myvocab-export-<YYYY-MM-DD-HHmm>/ (git-ignored) plus a .zip of it: README.md,
 *   manifest.json, sqlite/schema.sql + data.sql + myvocab.sqlite (a ready database file),
 *   json/<table>.json, csv/vocabulary.csv. It contains personal data: the command warns and never
 *   writes into the content repository. It runs on the owner's computer only (latest copy only).
 * - `--no-personal-data`: the same without personal data (the monthly snapshot of the content
 *   repository's workflow): personal tables stay empty, audit entries about users are left out, and
 *   the export refuses to write if any of it would remain (safeguard 5).
 * - `--content-only`: only the vocabulary CSV, by default to
 *   $CONTENT_DIR/snapshots/vocabulary-<YYYY-MM-DD>.csv (CONTENT_DIR defaults to ../MyVocab-Content).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { APP_VERSION } from '../src/version';
import {
  assertNoPersonalData,
  buildSqliteFile,
  DERIVED_TABLES,
  exportReadme,
  insertStatements,
  jsonRows,
  listTables,
  PERSONAL_TABLES,
  readRawTable,
  schemaSql,
  schemaVersion,
  vocabularyCsv,
  withoutPersonalData,
} from './lib/export-data';
import { d1HttpFromEnv } from './lib/d1-http';
import {
  apiDir,
  DB_NAME,
  localPersistFor,
  repoRoot,
  wranglerVars,
  writeConfigCopy,
} from './lib/wrangler-config';
import { zip } from './lib/zip';

const invokedFrom = process.env.INIT_CWD ?? process.cwd();

export type ExportArgs = {
  local: boolean;
  contentOnly: boolean;
  /** Leave out every personal table and audit entry about users (safeguard 5). */
  noPersonalData?: boolean;
  out: string | undefined;
  /** Tests: a wrangler config whose local state is a throw-away database. */
  config: string | undefined;
};

export function parseArgs(argv: string[]): ExportArgs {
  const args: ExportArgs = { local: false, contentOnly: false, out: undefined, config: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--local') args.local = true;
    else if (a === '--content-only') args.contentOnly = true;
    else if (a === '--no-personal-data') args.noPersonalData = true;
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--config') args.config = argv[++i];
    else if (a === '--') continue;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (args.config && !args.local) throw new Error('--config is only for local exports');
  if (args.contentOnly && args.noPersonalData) {
    throw new Error('Choose --content-only or --no-personal-data, not both');
  }
  return args;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateStamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function configPath(args: ExportArgs): string {
  if (args.config) return path.resolve(invokedFrom, args.config);
  return args.local
    ? path.join(apiDir, 'wrangler.jsonc')
    : writeConfigCopy({ remote: true, name: 'wrangler.export-remote.json' });
}

function wranglerExport(
  args: ExportArgs,
  output: string,
  part: '--no-data' | '--no-schema',
  /** For the data: only these tables (not the derived ones). */
  tables: readonly string[] = [],
) {
  const result = spawnSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'export',
      DB_NAME,
      args.local ? '--local' : '--remote',
      '--output',
      output,
      part,
      ...tables.flatMap((t) => ['--table', t]),
      '--skip-confirmation',
      ...(args.config ? ['--config', path.resolve(invokedFrom, args.config)] : []),
    ],
    { cwd: apiDir, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (result.status !== 0) throw new Error(`wrangler d1 export ${part} failed`);
}

function filesUnder(dir: string, base = dir): { name: string; data: Uint8Array }[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return filesUnder(full, base);
    return [{ name: path.relative(base, full), data: readFileSync(full) }];
  });
}

export async function runExport(args: ExportArgs, now = new Date()): Promise<string> {
  // In GitHub Actions (an API token, production): the D1 REST API, which needs D1 permissions only.
  const http = args.local ? null : d1HttpFromEnv(wranglerVars().CF_D1_DATABASE_ID);
  const proxy = http
    ? null
    : await getPlatformProxy<Env>({
        configPath: configPath(args),
        remoteBindings: !args.local,
        ...(args.config
          ? { persist: localPersistFor(path.resolve(invokedFrom, args.config)) }
          : {}),
      });
  try {
    const d1 = http ? http.asD1() : proxy!.env.DB;

    if (args.contentOnly) {
      const contentDir = path.resolve(repoRoot, process.env.CONTENT_DIR ?? '../MyVocab-Content');
      const out = args.out
        ? path.resolve(invokedFrom, args.out)
        : path.join(contentDir, 'snapshots', `vocabulary-${dateStamp(now)}.csv`);
      const { csv, terms } = await vocabularyCsv(d1);
      mkdirSync(path.dirname(out), { recursive: true });
      writeFileSync(out, csv);
      console.log(`Vocabulary snapshot: ${terms} terms → ${out}`);
      return out;
    }

    const stamp = `${dateStamp(now)}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const dir = args.out
      ? path.resolve(invokedFrom, args.out)
      : path.join(repoRoot, 'exports', `myvocab-export-${stamp}`);
    const contentDir = path.resolve(repoRoot, process.env.CONTENT_DIR ?? '../MyVocab-Content');
    const personal = !args.noPersonalData;
    if (personal && path.resolve(dir).startsWith(path.resolve(contentDir) + path.sep)) {
      throw new Error(
        'A full export contains personal data: never write it into the content repository.',
      );
    }
    for (const sub of ['sqlite', 'json', 'csv'])
      mkdirSync(path.join(dir, sub), { recursive: true });

    if (personal) {
      console.warn(
        '⚠️  A full export contains PERSONAL DATA (user emails, names, sessions). Keep it private and never commit it.',
      );
    }

    const allTables = await listTables(d1);
    // The derived tables are rebuilt after a restore, so their rows are left out; without personal
    // data, the personal tables are too. The schema keeps every table.
    const tables = allTables.filter(
      (t) => !DERIVED_TABLES.includes(t) && (personal || !PERSONAL_TABLES.includes(t)),
    );
    const counts: Record<string, number> = {};
    const raw: { name: string; rows: Record<string, unknown>[] }[] = [];
    for (const table of tables) {
      // Each table is read once: the JSON is made from the rows as stored.
      const stored = await readRawTable(d1, table);
      const rows = personal ? stored : withoutPersonalData(table, stored);
      raw.push({ name: table, rows });
      counts[table] = rows.length;
      writeFileSync(
        path.join(dir, 'json', `${table}.json`),
        `${JSON.stringify(jsonRows(table, rows), null, 2)}\n`,
      );
    }
    writeFileSync(path.join(dir, 'csv', 'vocabulary.csv'), (await vocabularyCsv(d1)).csv);

    const meta = {
      exportedAt: now.toISOString(),
      appVersion: APP_VERSION,
      schemaVersion: await schemaVersion(d1),
      source: args.local ? 'local' : 'production',
      noPersonalData: !personal,
      tables: counts,
      // Rebuilt with `pnpm db:rebuild-derived` after a restore.
      derivedNotExported: allTables.filter((t) => DERIVED_TABLES.includes(t)),
    };
    writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(meta, null, 2)}\n`);
    writeFileSync(
      path.join(dir, 'README.md'),
      await exportReadme(
        d1,
        // Every table of the schema, the derived ones too (with their notes).
        allTables.filter((t) => personal || !PERSONAL_TABLES.includes(t)),
        meta,
      ),
    );
    const schemaFile = path.join(dir, 'sqlite', 'schema.sql');
    // Without personal data, everything comes from plain reads (the monthly job needs no more).
    if (!personal) writeFileSync(schemaFile, await schemaSql(d1));

    await proxy?.dispose();
    if (personal) wranglerExport(args, schemaFile, '--no-data');
    const dataFile = path.join(dir, 'sqlite', 'data.sql');
    if (personal) wranglerExport(args, dataFile, '--no-schema', tables);
    else {
      // Written here, from the rows kept, so nothing personal can slip in. The tables come in name
      // order, not link order: links are checked once every row is in (D1 supports this pragma).
      writeFileSync(
        dataFile,
        `PRAGMA defer_foreign_keys = true;\n${raw.map((t) => insertStatements(t.name, t.rows)).join('\n')}\n`,
      );
    }
    buildSqliteFile(
      path.join(dir, 'sqlite', 'myvocab.sqlite'),
      readFileSync(schemaFile, 'utf8'),
      raw,
    );

    if (!personal) {
      try {
        assertNoPersonalData(dir);
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    }
    writeFileSync(`${dir}.zip`, zip(filesUnder(dir), now));
    console.log(
      `${personal ? 'Full export' : 'Export without personal data'} → ${dir} (+ ${path.basename(dir)}.zip)`,
    );
    return dir;
  } finally {
    await proxy?.dispose().catch(() => undefined);
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('scripts', 'export.ts'));
if (isMain) {
  runExport(parseArgs(process.argv.slice(2))).catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
