/**
 * pnpm db:rebuild-derived [--remote]
 *
 * Rebuilds every term's derived rows (ready cards, practice pool and counts, search words, term columns)
 * from the content tables. Run after the meaning-model migration or a very large import. Practices
 * see an empty pool while it runs (a few minutes for the whole vocabulary).
 */
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { getPlatformProxy } from 'wrangler';
import { createContainer } from '../src/container';
import { apiDir, localPersistFor, writeConfigCopy } from './lib/wrangler-config';

const invokedFrom = process.env.INIT_CWD ?? process.cwd();

function parseArgs(argv: string[]) {
  const args = { remote: false, config: undefined as string | undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--remote') args.remote = true;
    else if (a === '--config') args.config = argv[++i];
    else if (a === '--') continue;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

async function confirmRemote(): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    'This rebuilds the derived data of the PRODUCTION database. Type "REBUILD PRODUCTION" to continue: ',
  );
  rl.close();
  return answer.trim() === 'REBUILD PRODUCTION';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.remote && !(await confirmRemote())) {
    console.log('Cancelled.');
    return;
  }
  const config = args.config ? path.resolve(invokedFrom, args.config) : undefined;
  const proxy = await getPlatformProxy<Env>({
    configPath: args.remote
      ? writeConfigCopy({ remote: true, name: 'wrangler.rebuild-remote.json' })
      : (config ?? path.join(apiDir, 'wrangler.jsonc')),
    remoteBindings: args.remote,
    ...(config && !args.remote ? { persist: localPersistFor(config) } : {}),
  });
  try {
    const startedAt = Date.now();
    const terms = await createContainer(proxy.env.DB).derived.rebuildAll();
    console.log(
      `Rebuilt the derived data of ${terms} terms (${args.remote ? 'PRODUCTION' : 'local'} D1) in ${Math.round((Date.now() - startedAt) / 1000)} s.`,
    );
  } finally {
    await proxy.dispose();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
