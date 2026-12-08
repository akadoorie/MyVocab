/**
 * pnpm backup:report --kind <content|full|restoreTest> --status <ok|failed>
 *                    [--snapshot <dir>] [--previous <dir>] [--size <bytes>] [--commit <sha>]
 *
 * Run by the backup workflow in the private content repository (PRD §7.12) after each backup:
 * builds the report (rows per table from the snapshot's manifest, and for content what changed
 * since the previous snapshot), signs it with BACKUP_REPORT_SECRET and sends it to the app's
 * POST /api/internal/backups. Numbers, ids and a status only, never content. Prints the HTTP status
 * only; exits non-zero when the app refuses the report, so the workflow shows it.
 *
 * Environment: BACKUP_REPORT_SECRET (required), BACKUP_REPORT_URL (default: APP_URL in
 * wrangler.jsonc), GITHUB_REPOSITORY and GITHUB_RUN_ID (set by GitHub Actions). With
 * CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID), the job's token: its expiry goes with the
 * report, for the Secrets page (D-223); a failed check only leaves it out.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { backupReportSchema, type BackupReport, type TokenExpiry } from '@myvocab/contracts';
import { checkToken } from '../src/lib/cloudflare-token';
import { signReport } from '../src/lib/report-signature';
import { wranglerVars } from './lib/wrangler-config';

/** The tables whose rows are counted as added, edited or deleted (by id). */
export const CHANGE_TABLES = ['terms', 'meanings', 'topics'] as const;

type Rows = Record<string, unknown>[];

/** Rows added, edited (same id, different values) and deleted between two snapshots of a table. */
export function tableChanges(previous: Rows, current: Rows) {
  const key = (r: Record<string, unknown>) => String(r.id);
  const before = new Map(previous.map((r) => [key(r), JSON.stringify(r)]));
  let added = 0;
  let edited = 0;
  for (const r of current) {
    const old = before.get(key(r));
    if (old === undefined) added += 1;
    else if (old !== JSON.stringify(r)) edited += 1;
    before.delete(key(r));
  }
  return { added, edited, deleted: before.size };
}

function readRows(dir: string, table: string): Rows {
  const file = path.join(dir, 'json', `${table}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Rows) : [];
}

/** The changes over CHANGE_TABLES; null without a previous snapshot (the first run). */
export function snapshotChanges(previousDir: string | undefined, currentDir: string) {
  if (!previousDir || !existsSync(path.join(previousDir, 'manifest.json'))) return null;
  const total = { added: 0, edited: 0, deleted: 0 };
  for (const t of CHANGE_TABLES) {
    const c = tableChanges(readRows(previousDir, t), readRows(currentDir, t));
    total.added += c.added;
    total.edited += c.edited;
    total.deleted += c.deleted;
  }
  return total;
}

export function buildReport(args: {
  kind: BackupReport['kind'];
  status: BackupReport['status'];
  snapshot?: string;
  previous?: string;
  size?: number;
  commit?: string;
  repo?: string;
  runId?: string;
  tokenExpires?: TokenExpiry;
}): BackupReport {
  const report: Record<string, unknown> = { kind: args.kind, status: args.status };
  if (args.repo) report.repo = args.repo;
  if (args.runId) report.runId = args.runId;
  if (args.commit) report.commit = args.commit;
  if (args.size !== undefined) report.sizeBytes = args.size;
  if (args.tokenExpires) report.tokenExpires = args.tokenExpires;
  if (args.status === 'ok' && args.snapshot) {
    const manifest = JSON.parse(
      readFileSync(path.join(args.snapshot, 'manifest.json'), 'utf8'),
    ) as {
      tables?: Record<string, number>;
    };
    if (manifest.tables) report.tables = manifest.tables;
    if (args.kind === 'content') {
      const changes = snapshotChanges(args.previous, args.snapshot);
      if (changes) report.changes = changes;
    }
  }
  // Same schema as the app: a report the app would refuse fails here, before it is sent.
  return backupReportSchema.parse(report);
}

function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const size = get('size');
  return {
    kind: get('kind') as BackupReport['kind'],
    status: get('status') as BackupReport['status'],
    snapshot: get('snapshot'),
    previous: get('previous'),
    size: size === undefined ? undefined : Number(size),
    commit: get('commit') || undefined,
  };
}

async function main() {
  const secret = process.env.BACKUP_REPORT_SECRET ?? '';
  if (!secret) throw new Error('BACKUP_REPORT_SECRET is not set');
  const base = process.env.BACKUP_REPORT_URL || wranglerVars().APP_URL;
  if (!base) throw new Error('No report URL (BACKUP_REPORT_URL or APP_URL in wrangler.jsonc)');
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const tokenExpires = token
    ? await checkToken(token, process.env.CLOUDFLARE_ACCOUNT_ID || undefined).catch(
        (err: unknown) => {
          console.log(`Token expiry not checked: ${err instanceof Error ? err.message : 'error'}`);
          return undefined;
        },
      )
    : undefined;
  const report = buildReport({
    ...parseArgs(process.argv.slice(2)),
    tokenExpires,
    repo: process.env.GITHUB_REPOSITORY,
    runId: process.env.GITHUB_RUN_ID,
  });
  const body = JSON.stringify(report);
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/api/internal/backups', base), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Report-Timestamp': timestamp,
      'X-Report-Signature': await signReport(secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  console.log(`Backup report (${report.kind}, ${report.status}): HTTP ${res.status}`);
  if (res.status !== 204) process.exitCode = 1;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('scripts', 'backup-report.ts'));
if (isMain) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
