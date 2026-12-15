/**
 * Starts the app for Playwright (PRD §17): builds the SPA, creates a fresh local D1 with only the
 * synthetic seed/sample.csv (never real vocabulary), then runs `wrangler dev` with test
 * configuration on the port from scripts/e2e-port.mjs (8788 in the main folder).
 *
 * To start faster, the SPA is built with vite only (the type check is its own CI step) while the
 * database is prepared, and a seeded database is kept and copied, made again only when something it
 * is made from changes (see seedInputs).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { e2ePort } from './e2e-port.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(root, 'apps', 'api');
const persistTo = path.join(apiDir, '.wrangler', 'e2e-state');
const shell = process.platform === 'win32';
const PORT = e2ePort(root);

const quoteForShell = (arg) => (shell ? `"${arg}"` : arg);

function runAsync(cmd, args, cwd = root) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', shell });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} failed`)),
    );
  });
}

/** Every file the seeded database is made from: the schema, the sample data and the code that imports it. */
function seedInputs() {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(p);
      } else files.push(p);
    }
  };
  for (const dir of [
    path.join(apiDir, 'migrations'),
    path.join(apiDir, 'scripts'),
    path.join(apiDir, 'src'),
    path.join(root, 'packages', 'core', 'src'),
    path.join(root, 'packages', 'contracts', 'src'),
  ])
    walk(dir);
  files.push(path.join(root, 'seed', 'sample.csv'), path.join(apiDir, 'wrangler.jsonc'));
  files.push(fileURLToPath(import.meta.url));
  return files.sort();
}

function seedKey() {
  const h = createHash('sha256');
  for (const f of seedInputs())
    h.update(path.relative(root, f)).update('\0').update(readFileSync(f));
  return h.digest('hex').slice(0, 16);
}

async function prepareDatabase() {
  const cacheRoot = path.join(apiDir, '.wrangler', 'e2e-seeded');
  const cached = path.join(cacheRoot, seedKey());
  rmSync(persistTo, { recursive: true, force: true });
  if (existsSync(path.join(cached, 'ok'))) {
    cpSync(cached, persistTo, { recursive: true });
    rmSync(path.join(persistTo, 'ok'), { force: true });
    console.log(`e2e: seeded database copied from ${path.relative(root, cached)}`);
    return;
  }
  await runAsync(
    'pnpm',
    [
      'exec',
      'tsx',
      'scripts/seed.ts',
      '--file',
      path.join(root, 'seed', 'sample.csv'),
      '--persist-to',
      persistTo,
    ],
    apiDir,
  );
  // Every spec, on both projects, starts guest sessions from the same local IP: raise the hourly
  // guest limit (default 10) so they don't run into it. The limit itself is covered by API tests.
  await runAsync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'myvocab-prod',
      '--local',
      '--persist-to',
      persistTo,
      '--command',
      // With a shell (Windows) the SQL needs quotes to stay one argument; without one (CI) it must not.
      quoteForShell(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ('guests.practicesPerDay', '1000', ${Date.now()})`,
      ),
    ],
    apiDir,
  );
  // Keep only the newest seeded copy.
  rmSync(cacheRoot, { recursive: true, force: true });
  cpSync(persistTo, cached, { recursive: true });
  writeFileSync(path.join(cached, 'ok'), '');
}

await Promise.all([
  runAsync('pnpm', ['--filter', '@myvocab/web', 'exec', 'vite', 'build']),
  prepareDatabase(),
]);

// Everything the Worker needs, so CI (which has no .dev.vars) runs the same as a local machine.
// Test values only; Turnstile uses Cloudflare's always-pass test keys.
const vars = {
  ENVIRONMENT: 'test',
  APP_URL: `http://localhost:${PORT}`,
  TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  USAGE_HASH_SECRET: 'e2e-usage-hash-secret-0123456789',
  PRACTICE_TOKEN_SECRET: 'e2e-practice-token-secret-0123456789abcdef',
  PUBLIC_CACHE_SECONDS: '0',
  BETTER_AUTH_SECRET: 'e2e-better-auth-secret-0123456789abcdef',
  GOOGLE_CLIENT_ID: 'e2e-client-id',
  GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
  ADMIN_EMAILS: 'owner@example.test',
  CF_ACCESS_TEAM_DOMAIN: '',
  CF_ACCESS_AUD: '',
  // Never Cloudflare's real analytics from e2e runs, even with a token in .dev.vars.
  CF_ACCOUNT_ID: '',
  CF_ANALYTICS_TOKEN: '',
};
// All specs also share one address for the burst limits on new practices (10 a minute) and on the
// home data and counts (60 a minute; refused, a page looks signed out), and on admin calls (120 a
// minute; every admin page also loads the quick-terms count, D-274), which the whole run goes
// over on a fast machine (CI). Only this server gets higher ones, in a copy of the Worker's
// configuration (git-ignored); the limits themselves are covered by API tests.
const E2E_CONFIG = 'wrangler.e2e.jsonc';
let config = readFileSync(path.join(apiDir, 'wrangler.jsonc'), 'utf8');
for (const name of ['RL_PRACTICES', 'RL_COUNTS', 'RL_ADMIN']) {
  const limit = new RegExp(`("name": "${name}".*?"limit": )\\d+`);
  if (!limit.test(config)) throw new Error(`${name} not found in wrangler.jsonc`);
  config = config.replace(limit, (_, before) => `${before}1000`);
}
writeFileSync(path.join(apiDir, E2E_CONFIG), config);

const child = spawn(
  'pnpm',
  [
    'exec',
    'wrangler',
    'dev',
    '--config',
    E2E_CONFIG,
    '--port',
    PORT,
    '--persist-to',
    persistTo,
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ],
  { cwd: apiDir, stdio: 'inherit', shell },
);
// On Windows the child is a shell: killing it alone leaves wrangler and workerd running on the
// port. Stop the whole process tree instead.
const stop = () => {
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
