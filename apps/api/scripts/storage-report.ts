/**
 * pnpm storage:report --repo <owner/name> [--repo <owner/name> …]
 *
 * Run once a day by the backup workflow in the private content repository (D-294): measures each
 * GitHub repository (its size, the files of its default branch by top folder, the largest file,
 * the workflow artifacts not yet expired by kind, the caches), signs the report with
 * BACKUP_REPORT_SECRET and sends it to the app's POST /api/internal/storage. Sizes and counts only,
 * never content. Prints the HTTP status only; exits non-zero when the app refuses the report.
 *
 * Environment: BACKUP_REPORT_SECRET (required), GITHUB_TOKEN (the job's token: it reads its own
 * repository; a public one needs nothing more), BACKUP_REPORT_URL (default: APP_URL in
 * wrangler.jsonc). A figure GitHub won't give (no access to a cache, a tree too big to list) is
 * left out rather than failing the report.
 */
import path from 'node:path';
import { storageReportSchema, type StorageReport } from '@myvocab/contracts';
import { artifactKind } from '@myvocab/core';
import { signReport } from '../src/lib/report-signature';
import { wranglerVars } from './lib/wrangler-config';

const API = 'https://api.github.com';
/** The most folders one repository reports: the biggest; the rest are added to the last. */
const MAX_FOLDERS = 50;

type Get = (url: string) => Promise<unknown | null>;

/**
 * A GET against GitHub's API; null when GitHub answers with an error (no access, not found). The
 * job's token belongs to its own repository: when GitHub refuses it for another (public) one, the
 * request is made again without it, as public data needs none.
 */
export function githubGet(token: string | undefined, fetcher: typeof fetch = fetch): Get {
  const send = (url: string, withToken: boolean) =>
    fetcher(url.startsWith('http') ? url : `${API}${url}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'storage-report',
        ...(withToken && token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
  return async (url) => {
    let res = await send(url, true);
    if (token && (res.status === 401 || res.status === 403)) res = await send(url, false);
    if (!res.ok) return null;
    return res.json();
  };
}

/** A folder name as the app accepts it ("." for the files at the top). */
function folderName(name: string): string {
  return name.replace(/[^\w.-]/g, '_').slice(0, 64) || '_';
}

/** The default branch's files by top folder, and the largest file. Exported for tests. */
export function treeSizes(tree: { path: string; type: string; size?: number }[]): {
  files: Record<string, number>;
  largest: number;
} {
  const by = new Map<string, number>();
  let largest = 0;
  for (const entry of tree) {
    if (entry.type !== 'blob' || typeof entry.size !== 'number') continue;
    const slash = entry.path.indexOf('/');
    const folder = slash < 0 ? '.' : folderName(entry.path.slice(0, slash));
    by.set(folder, (by.get(folder) ?? 0) + entry.size);
    largest = Math.max(largest, entry.size);
  }
  const sorted = [...by.entries()].sort((a, b) => b[1] - a[1]);
  if (sorted.length > MAX_FOLDERS) {
    const rest = sorted.splice(MAX_FOLDERS - 1).reduce((sum, [, n]) => sum + n, 0);
    sorted.push(['_more', rest]);
  }
  return { files: Object.fromEntries(sorted), largest };
}

/** Artifacts not yet expired, by kind. Exported for tests. */
export function artifactKinds(
  artifacts: { name: string; size_in_bytes: number; expired: boolean }[],
): StorageReport['repos'][number]['artifacts'] {
  const by = new Map<string, { count: number; bytes: number }>();
  for (const a of artifacts) {
    if (a.expired) continue;
    const kind = folderName(artifactKind(a.name)).slice(0, 100);
    const k = by.get(kind) ?? { count: 0, bytes: 0 };
    k.count += 1;
    k.bytes += a.size_in_bytes;
    by.set(kind, k);
  }
  return [...by.entries()]
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .slice(0, 50)
    .map(([kind, k]) => ({ kind, ...k }));
}

/** One repository's figures. Exported for tests. */
export async function measureRepo(get: Get, repo: string): Promise<StorageReport['repos'][number]> {
  const info = (await get(`/repos/${repo}`)) as {
    size: number;
    private: boolean;
    default_branch: string;
  } | null;
  if (!info) throw new Error(`GitHub gave no details of ${repo}`);
  const result: StorageReport['repos'][number] = {
    repo,
    visibility: info.private ? 'private' : 'public',
    // GitHub gives the size in kilobytes (KiB).
    sizeBytes: info.size * 1024,
  };
  const tree = (await get(
    `/repos/${repo}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`,
  )) as { tree: { path: string; type: string; size?: number }[]; truncated: boolean } | null;
  // A truncated list would undercount the files (and overstate older versions): left out.
  if (tree && !tree.truncated) {
    const { files, largest } = treeSizes(tree.tree);
    result.files = files;
    result.largestFileBytes = largest;
  }
  // Left out when GitHub won't list them (never reported as none).
  const artifacts: { name: string; size_in_bytes: number; expired: boolean }[] = [];
  let listed = false;
  for (let page = 1; page <= 20; page += 1) {
    const res = (await get(`/repos/${repo}/actions/artifacts?per_page=100&page=${page}`)) as {
      artifacts: { name: string; size_in_bytes: number; expired: boolean }[];
    } | null;
    if (!res) break;
    listed = true;
    artifacts.push(...res.artifacts);
    if (res.artifacts.length < 100) break;
  }
  if (listed) result.artifacts = artifactKinds(artifacts);
  const cache = (await get(`/repos/${repo}/actions/cache/usage`)) as {
    active_caches_size_in_bytes?: number;
  } | null;
  if (typeof cache?.active_caches_size_in_bytes === 'number') {
    result.cacheBytes = cache.active_caches_size_in_bytes;
  }
  return result;
}

export async function buildStorageReport(get: Get, repos: string[]): Promise<StorageReport> {
  const measured = [];
  for (const repo of repos) measured.push(await measureRepo(get, repo));
  // Same schema as the app: a report the app would refuse fails here, before it is sent.
  return storageReportSchema.parse({ repos: measured });
}

function repoArgs(argv: string[]): string[] {
  const repos: string[] = [];
  argv.forEach((a, i) => {
    if (a === '--repo' && argv[i + 1]) repos.push(argv[i + 1]!);
  });
  return [...new Set(repos)];
}

async function main() {
  const secret = process.env.BACKUP_REPORT_SECRET ?? '';
  if (!secret) throw new Error('BACKUP_REPORT_SECRET is not set');
  const base = process.env.BACKUP_REPORT_URL || wranglerVars().APP_URL;
  if (!base) throw new Error('No report URL (BACKUP_REPORT_URL or APP_URL in wrangler.jsonc)');
  const repos = repoArgs(process.argv.slice(2));
  if (repos.length === 0) throw new Error('No --repo given');
  const report = await buildStorageReport(githubGet(process.env.GITHUB_TOKEN), repos);
  const body = JSON.stringify(report);
  const timestamp = String(Date.now());
  const res = await fetch(new URL('/api/internal/storage', base), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Report-Timestamp': timestamp,
      'X-Report-Signature': await signReport(secret, timestamp, body),
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  console.log(`Storage report (${report.repos.length} repositories): HTTP ${res.status}`);
  if (res.status !== 204) process.exitCode = 1;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('scripts', 'storage-report.ts'));
if (isMain) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
