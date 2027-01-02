// Prints the host of APP_URL (wrangler.jsonc) for `wrangler deploy --domain` (deploy.yml), or
// nothing when the app runs on its workers.dev address.
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
const json = source.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
const host = new URL(JSON.parse(json).vars.APP_URL).hostname;
if (!host.endsWith('.workers.dev')) console.log(host);
