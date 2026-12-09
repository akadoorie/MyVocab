/**
 * The port the E2E app server listens on, shared by playwright.config.ts and scripts/e2e-server.mjs.
 * E2E_PORT wins when set. Otherwise the port follows the folder, so copies of the repo checked out
 * side by side (git worktrees in .claude/worktrees/<name>) never share a server: the main folder
 * and worktree "a" use 8788, "b" 8798, "c" 8808, …; any other worktree name gets a fixed port
 * derived from the name.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE_E2E_PORT = 8788;

/**
 * @param {string} root the repository folder
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function e2ePort(root, env = process.env) {
  if (env.E2E_PORT) return env.E2E_PORT;
  const match = root.replace(/\\/g, '/').match(/\/\.claude\/worktrees\/([^/]+)\/?$/);
  if (!match) return String(BASE_E2E_PORT);
  const name = match[1].toLowerCase();
  if (/^[a-z]$/.test(name)) return String(BASE_E2E_PORT + 10 * (name.charCodeAt(0) - 97));
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 10007;
  return String(BASE_E2E_PORT + 10 * (26 + (hash % 40)));
}

/** The repository folder this file lives in. */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
