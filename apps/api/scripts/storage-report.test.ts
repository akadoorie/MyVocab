import { describe, expect, it } from 'vitest';
import { artifactKinds, buildStorageReport, githubGet, treeSizes } from './storage-report';

describe('storage report (D-294)', () => {
  it('sums the files by top folder ("." for the top) and finds the largest', () => {
    expect(
      treeSizes([
        { path: 'README.md', type: 'blob', size: 100 },
        { path: 'docs', type: 'tree' },
        { path: 'docs/a.md', type: 'blob', size: 300 },
        { path: 'docs/deep/b.md', type: 'blob', size: 50 },
        { path: 'odd name/c.txt', type: 'blob', size: 7 },
      ]),
    ).toEqual({ files: { docs: 350, '.': 100, odd_name: 7 }, largest: 300 });
  });

  it('keeps 50 folders at most, the rest added together', () => {
    const tree = Array.from({ length: 60 }, (_, i) => ({
      path: `f${i}/x`,
      type: 'blob',
      size: 1000 - i,
    }));
    const { files } = treeSizes(tree);
    expect(Object.keys(files)).toHaveLength(50);
    expect(files._more).toBe(
      Array.from({ length: 11 }, (_, i) => 1000 - 49 - i).reduce((a, b) => a + b),
    );
  });

  it('counts artifacts not yet expired by kind, a run number dropped', () => {
    expect(
      artifactKinds([
        { name: 'full-backup-48080077420', size_in_bytes: 700, expired: false },
        { name: 'full-backup-48350655720', size_in_bytes: 800, expired: false },
        { name: 'content-backup', size_in_bytes: 400, expired: false },
        { name: 'content-backup', size_in_bytes: 400, expired: true },
      ]),
    ).toEqual([
      { kind: 'full-backup', count: 2, bytes: 1500 },
      { kind: 'content-backup', count: 1, bytes: 400 },
    ]);
  });

  it('builds a report the app accepts, leaving out what GitHub won’t give', async () => {
    const answers: Record<string, unknown> = {
      '/repos/someone/private-repo': { size: 5000, private: true, default_branch: 'main' },
      '/repos/someone/private-repo/git/trees/main?recursive=1': {
        truncated: false,
        tree: [{ path: 'docs/a.md', type: 'blob', size: 2048 }],
      },
      '/repos/someone/private-repo/actions/artifacts?per_page=100&page=1': {
        artifacts: [{ name: 'content-backup', size_in_bytes: 900, expired: false }],
      },
      '/repos/someone/private-repo/actions/cache/usage': { active_caches_size_in_bytes: 12345 },
      '/repos/someone/public-repo': { size: 10, private: false, default_branch: 'main' },
      // Too big to list: the files are left out.
      '/repos/someone/public-repo/git/trees/main?recursive=1': { truncated: true, tree: [] },
      '/repos/someone/public-repo/actions/artifacts?per_page=100&page=1': { artifacts: [] },
    };
    const get = async (url: string) => answers[url] ?? null;
    answers['/repos/someone/closed-repo'] = { size: 1, private: false, default_branch: 'main' };
    const report = await buildStorageReport(get, [
      'someone/private-repo',
      'someone/public-repo',
      'someone/closed-repo',
    ]);
    expect(report.repos).toEqual([
      {
        repo: 'someone/private-repo',
        visibility: 'private',
        sizeBytes: 5000 * 1024,
        files: { docs: 2048 },
        largestFileBytes: 2048,
        artifacts: [{ kind: 'content-backup', count: 1, bytes: 900 }],
        cacheBytes: 12345,
      },
      { repo: 'someone/public-repo', visibility: 'public', sizeBytes: 10240, artifacts: [] },
      // GitHub wouldn't list the third one's artifacts: left out, never reported as none.
      { repo: 'someone/closed-repo', visibility: 'public', sizeBytes: 1024 },
    ]);
  });

  it('fails when a repository can’t be read at all', async () => {
    await expect(buildStorageReport(async () => null, ['someone/missing'])).rejects.toThrow(
      'someone/missing',
    );
  });

  it('asks again without the token when GitHub refuses it for another repository', async () => {
    const seen: (string | null)[] = [];
    const fetcher = (async (_url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get('Authorization');
      seen.push(auth);
      return auth ? new Response('no', { status: 403 }) : Response.json({ ok: 2 });
    }) as typeof fetch;
    expect(await githubGet('tkn', fetcher)('/repos/a/b/actions/cache/usage')).toEqual({ ok: 2 });
    expect(seen).toEqual(['Bearer tkn', null]);
  });

  it('asks GitHub with the token, and gives null for an error answer', async () => {
    const seen: [string, Headers][] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen.push([url, new Headers(init?.headers)]);
      return new Response(url.endsWith('/missing') ? 'no' : '{"ok":1}', {
        status: url.endsWith('/missing') ? 404 : 200,
      });
    }) as typeof fetch;
    const get = githubGet('tkn', fetcher);
    expect(await get('/repos/a/b')).toEqual({ ok: 1 });
    expect(await get('/repos/a/missing')).toBeNull();
    expect(seen[0]![0]).toBe('https://api.github.com/repos/a/b');
    expect(seen[0]![1].get('Authorization')).toBe('Bearer tkn');
  });
});
