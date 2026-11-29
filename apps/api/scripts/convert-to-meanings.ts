/**
 * pnpm db:convert-meanings --in <old.csv> [--in <more.csv>] [--out <dir>] [--name <name>]
 *
 * ONE-OFF (plan, phase 7; D-133): converts the old vocabulary CSV (one item per word, from the
 * export of the version before terms and meanings) to the new import format, one row per term in a
 * meaning, and writes a review report next to it. By default both go to
 * $CONTENT_DIR/reviews/<YYYY-MM-DD>-meanings.{csv,md} (CONTENT_DIR defaults to ../MyVocab-Content).
 * It never writes inside this public repository (real vocabulary). Delete this script after the
 * production conversion.
 */
import { serializeTermsCsv } from '@myvocab/core';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { convert, parseOldCsv, renderReport, type OldItem } from './lib/convert-meanings';
import { repoRoot } from './lib/wrangler-config';

const invokedFrom = process.env.INIT_CWD ?? process.cwd();

export type ConvertArgs = { inputs: string[]; out: string | undefined; name: string | undefined };

export function parseArgs(argv: string[]): ConvertArgs {
  const args: ConvertArgs = { inputs: [], out: undefined, name: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--in') args.inputs.push(argv[++i] ?? '');
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--name') args.name = argv[++i];
    else if (a === '--') continue;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (args.inputs.length === 0 || args.inputs.some((f) => !f)) {
    throw new Error('Give the old vocabulary CSV with --in <file> (repeat for more files)');
  }
  return args;
}

export function runConvert(args: ConvertArgs, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const contentDir = path.resolve(repoRoot, process.env.CONTENT_DIR ?? '../MyVocab-Content');
  const outDir = args.out ? path.resolve(invokedFrom, args.out) : path.join(contentDir, 'reviews');
  const inside = path.relative(repoRoot, outDir);
  if (!inside.startsWith('..') && !path.isAbsolute(inside)) {
    throw new Error(
      'The converted file holds real vocabulary: never write it inside this repository.',
    );
  }
  const files = args.inputs.map((f) => path.resolve(invokedFrom, f));
  const items: OldItem[] = files.flatMap((f) =>
    parseOldCsv(readFileSync(f, 'utf8'), path.basename(f)),
  );
  const { terms, report } = convert(items);
  // Languages in a stable order: those of the items first, as they appear.
  const languages = [...new Set(items.map((i) => i.lang))];
  const base = args.name ?? `${date}-meanings`;
  mkdirSync(outDir, { recursive: true });
  const csvPath = path.join(outDir, `${base}.csv`);
  const reportPath = path.join(outDir, `${base}.md`);
  writeFileSync(csvPath, serializeTermsCsv(terms, languages));
  writeFileSync(
    reportPath,
    renderReport(report, terms, { inputs: files.map((f) => path.basename(f)), date }),
  );
  return { csvPath, reportPath, report };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('scripts', 'convert-to-meanings.ts'));
if (isMain) {
  try {
    const { csvPath, reportPath, report } = runConvert(parseArgs(process.argv.slice(2)));
    console.log(
      `${report.items} items → ${report.meanings} meanings (${report.merged} shared), ${report.newTerms} new terms (Card: No), ${report.links} links.`,
    );
    console.log(`${report.flags.length} flags to review, ${report.blocking} blocking.`);
    console.log(`Converted: ${csvPath}\nReview:    ${reportPath}`);
    if (report.blocking > 0) process.exitCode = 2;
  } catch (err: unknown) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
