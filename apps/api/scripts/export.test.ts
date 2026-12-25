import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { getPlatformProxy } from 'wrangler';
import { runExport } from './export';
import { restoreTest } from './restore-test';
import { assertNoPersonalData, DERIVED_TABLES, readRawTable } from './lib/export-data';
import { apiDir, DB_NAME, localPersistFor, repoRoot, writeConfigCopy } from './lib/wrangler-config';

/**
 * PRD §17 "Scripts": export round-trip and full-export checks, each against a throw-away local
 * D1 (a wrangler config copy whose local state lives in a temp folder). Synthetic data only.
 */

const shell = process.platform === 'win32';
const temp = mkdtempSync(path.join(tmpdir(), 'myvocab-export-'));

function freshDb(name: string): string {
  return writeConfigCopy({ remote: false, dir: path.join(temp, name) });
}

function seed(config: string, file: string) {
  const res = spawnSync(
    'pnpm',
    ['exec', 'tsx', 'scripts/seed.ts', '--config', config, '--file', file],
    {
      cwd: apiDir,
      stdio: 'pipe',
      shell,
      encoding: 'utf8',
    },
  );
  if (res.status !== 0) throw new Error(`seed failed: ${res.stdout}\n${res.stderr}`);
}

async function withDb<T>(config: string, fn: (d1: D1Database) => Promise<T>): Promise<T> {
  const proxy = await getPlatformProxy<Env>({
    configPath: config,
    persist: localPersistFor(config),
  });
  try {
    return await fn(proxy.env.DB);
  } finally {
    await proxy.dispose();
  }
}

/**
 * All vocabulary content, comparable across databases: term ids differ, meaning ids are kept by
 * the round trip (the export writes them in the `meaning` column).
 */
async function content(d1: D1Database) {
  const terms = await d1
    .prepare(
      `SELECT t.lang, t.text, t.is_card, t.in_sample_set, t.literal, t.literal_same_as_translation,
              (SELECT group_concat(slug, '|') FROM (SELECT c.slug FROM term_topics tt
                 JOIN topics c ON c.id = tt.topic_id WHERE tt.term_id = t.id ORDER BY c.slug))
                AS topics,
              (SELECT json_group_array(json_array(x.meaning_id, x.position_in_term,
                 x.position_in_meaning, x.hints, x.other_synonyms))
               FROM (SELECT * FROM term_meanings WHERE term_id = t.id ORDER BY position_in_term) AS x)
                AS links
       FROM terms t WHERE t.deleted_at IS NULL ORDER BY t.lang, t.normalized_text`,
    )
    .all();
  const glosses = await d1
    .prepare('SELECT meaning_id, lang, text FROM meaning_glosses ORDER BY meaning_id, lang')
    .all();
  return { terms: terms.results, glosses: glosses.results };
}

const source = freshDb('source');

beforeAll(() => {
  seed(source, path.join(repoRoot, 'seed', 'sample.csv'));
});

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe('pnpm db:export', () => {
  it('round-trip: export --content-only, import into an empty database, identical content', async () => {
    const out = path.join(temp, 'vocabulary.csv');
    await runExport({ local: true, contentOnly: true, out, config: source });
    const csv = readFileSync(out);
    expect([...csv.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM for Excel

    const target = freshDb('target');
    seed(target, out);
    const [a, b] = [await withDb(source, content), await withDb(target, content)];
    // Only the synthetic sample: proves the throw-away databases were used, not apps/api/.wrangler.
    expect(a.terms.length).toBe(19); // 20 rows: sample-word-2 has two meanings
    expect(a.terms.every((row) => /sample|לדוגמה/.test(String(row.text)))).toBe(true);
    expect(a.glosses.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('full export: manifest counts, JSON per table, CSV, zip, and a schema that recreates the database', async () => {
    const dir = path.join(temp, 'full');
    await runExport({ local: true, contentOnly: false, out: dir, config: source });
    for (const file of [
      'README.md',
      'manifest.json',
      'sqlite/schema.sql',
      'sqlite/data.sql',
      'csv/vocabulary.csv',
      'json/terms.json',
      'json/term_meanings.json',
      'json/user.json',
      'json/audit_log.json',
    ]) {
      expect(existsSync(path.join(dir, file)), file).toBe(true);
    }

    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
      source: string;
      schemaVersion: string;
      tables: Record<string, number>;
    };
    expect(manifest.source).toBe('local');
    expect(manifest.schemaVersion).toMatch(/^0\d{3}_/);
    const counts = await withDb(source, async (d1) => {
      const out: Record<string, number> = {};
      for (const table of Object.keys(manifest.tables)) {
        out[table] = (await d1
          .prepare(`SELECT COUNT(*) AS n FROM "${table}"`)
          .first<{ n: number }>())!.n;
      }
      return out;
    });
    expect(manifest.tables).toEqual(counts);
    expect(manifest.tables.terms).toBe(19);
    // The derived tables are rebuilt after a restore: their rows are left out, their schema stays.
    expect((manifest as { derivedNotExported?: string[] }).derivedNotExported?.toSorted()).toEqual(
      [...DERIVED_TABLES].sort(),
    );
    const sourceCards = await withDb(source, (d1) =>
      d1.prepare('SELECT COUNT(*) AS n FROM term_cards').first<{ n: number }>(),
    );
    expect(sourceCards!.n).toBeGreaterThan(0);
    for (const table of DERIVED_TABLES) {
      expect(manifest.tables, table).not.toHaveProperty(table);
      expect(existsSync(path.join(dir, 'json', `${table}.json`)), table).toBe(false);
    }
    const dataSql = readFileSync(path.join(dir, 'sqlite', 'data.sql'), 'utf8');
    expect(dataSql).toMatch(/INSERT INTO "?terms"? /);
    expect(dataSql).not.toMatch(/INSERT INTO "?(term_cards|practice_pool|term_search_words)"? /);
    expect(readFileSync(path.join(dir, 'sqlite', 'schema.sql'), 'utf8')).toMatch(
      /CREATE TABLE [`"]?term_cards/,
    );
    expect(readFileSync(path.join(dir, 'README.md'), 'utf8')).toContain('pnpm db:rebuild-derived');

    const terms = JSON.parse(readFileSync(path.join(dir, 'json', 'terms.json'), 'utf8')) as {
      literal: unknown;
      literal_same_as_translation: unknown;
      created_at: number;
      created_at_iso: string;
    }[];
    expect(terms).toHaveLength(manifest.tables.terms!);
    expect(typeof terms[0]!.literal).toBe('object');
    expect(Array.isArray(terms[0]!.literal_same_as_translation)).toBe(true);
    expect(terms[0]!.created_at_iso).toBe(new Date(terms[0]!.created_at).toISOString());
    const links = JSON.parse(
      readFileSync(path.join(dir, 'json', 'term_meanings.json'), 'utf8'),
    ) as { hints: unknown }[];
    expect(Array.isArray(links[0]!.hints)).toBe(true);
    expect(readFileSync(path.join(dir, 'README.md'), 'utf8')).toContain('personal data');

    // The zip holds every file of the folder.
    const zipped = readFileSync(`${dir}.zip`);
    expect(zipped.readUInt32LE(0)).toBe(0x04034b50);
    const end = zipped.length - 22;
    expect(zipped.readUInt32LE(end)).toBe(0x06054b50);
    // README, manifest, schema.sql, data.sql, myvocab.sqlite, the CSV, and one JSON per table.
    expect(zipped.readUInt16LE(end + 10)).toBe(6 + Object.keys(manifest.tables).length);

    // The ready SQLite file opens with every content table and its rows.
    const sqlite = new DatabaseSync(path.join(dir, 'sqlite', 'myvocab.sqlite'), { readOnly: true });
    try {
      for (const table of [
        'terms',
        'meanings',
        'term_meanings',
        'meaning_glosses',
        'term_topics',
      ]) {
        const n = (sqlite.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
        expect(Number(n), table).toBe(manifest.tables[table]);
      }
    } finally {
      sqlite.close();
    }

    // schema.sql recreates every table in a fresh database.
    const fresh = freshDb('fresh');
    const res = spawnSync(
      'pnpm',
      [
        'exec',
        'wrangler',
        'd1',
        'execute',
        DB_NAME,
        '--local',
        '--config',
        fresh,
        '--file',
        path.join(dir, 'sqlite', 'schema.sql'),
      ],
      { cwd: apiDir, stdio: 'pipe', shell, encoding: 'utf8' },
    );
    expect(res.status, res.stderr).toBe(0);
    const tables = await withDb(fresh, async (d1) =>
      (
        await d1
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'",
          )
          .all<{ name: string }>()
      ).results.map((r) => r.name),
    );
    for (const table of Object.keys(manifest.tables)) expect(tables).toContain(table);
  });

  it('reads a table in pages from the last rowid, every row once and in order', async () => {
    const db = freshDb('pages');
    seed(db, path.join(repoRoot, 'seed', 'sample.csv'));
    await withDb(db, async (d1) => {
      // More than two pages of a table with rowids (a page is 2000 rows).
      const before = (await readRawTable(d1, 'audit_log')).length;
      await d1
        .prepare(
          `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 4499)
           INSERT INTO audit_log (actor_email, action, entity_type, entity_id, details, created_at)
           SELECT 'a@example.test', 'test.page', 'test', i, '{}', i FROM n`,
        )
        .run();
      const rows = await readRawTable(d1, 'audit_log');
      expect(rows).toHaveLength(before + 4500);
      const ids = rows.map((r) => Number(r.id));
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
      expect(new Set(ids).size).toBe(ids.length);
      expect(rows[0]).not.toHaveProperty('_export_rowid');
      // A WITHOUT ROWID table is read by its key.
      const links = await readRawTable(d1, 'term_meanings');
      const n = await d1.prepare('SELECT COUNT(*) AS n FROM term_meanings').first<{ n: number }>();
      expect(links).toHaveLength(n!.n);
    });
  });

  it('refuses to write a full export into the content repository', async () => {
    const contentDir = path.resolve(repoRoot, process.env.CONTENT_DIR ?? '../MyVocab-Content');
    await expect(
      runExport({
        local: true,
        contentOnly: false,
        out: path.join(contentDir, 'oops'),
        config: source,
      }),
    ).rejects.toThrow(/personal data/);
  });

  it('--no-personal-data leaves out every personal table and audit entry about users', async () => {
    await withDb(source, async (d1) => {
      const now = Date.now();
      await d1.batch([
        d1
          .prepare(
            `INSERT OR IGNORE INTO "user" (id, name, email, email_verified, created_at, updated_at)
             VALUES ('u-export', 'Export Learner', 'learner@example.test', 1, ?, ?)`,
          )
          .bind(now, now),
        d1
          .prepare(
            `INSERT OR IGNORE INTO user_known_terms (user_id, term_id, lang_target, known_in_round, known_at)
             SELECT 'u-export', id, 'he', 1, ? FROM terms LIMIT 1`,
          )
          .bind(now),
        d1
          .prepare(
            `INSERT INTO audit_log (actor_email, action, entity_type, entity_id, created_at)
             VALUES (NULL, 'limit.exceeded', 'usage', 'user:u-export', ?),
                    ('admin@example.test', 'term.update', 'term', 'x', ?)`,
          )
          .bind(now, now),
      ]);
    });
    const dir = path.join(temp, 'no-personal');
    await runExport({
      local: true,
      contentOnly: false,
      noPersonalData: true,
      out: dir,
      config: source,
    });
    for (const table of [
      'user',
      'session',
      'account',
      'verification',
      'user_known_terms',
      'user_saved_cards',
      'usage_counters',
    ]) {
      expect(existsSync(path.join(dir, 'json', `${table}.json`)), table).toBe(false);
    }
    const audit = JSON.parse(readFileSync(path.join(dir, 'json', 'audit_log.json'), 'utf8')) as {
      entity_type: string;
    }[];
    expect(audit.some((a) => a.entity_type === 'usage' || a.entity_type === 'user')).toBe(false);
    expect(audit.some((a) => a.entity_type === 'term')).toBe(true); // content history stays
    expect(readFileSync(path.join(dir, 'sqlite', 'data.sql'), 'utf8')).not.toMatch(
      /INSERT INTO "user"/,
    );
    const sqlite = new DatabaseSync(path.join(dir, 'sqlite', 'myvocab.sqlite'), { readOnly: true });
    try {
      expect((sqlite.prepare('SELECT COUNT(*) AS n FROM "user"').get() as { n: number }).n).toBe(0);
      expect(
        Number((sqlite.prepare('SELECT COUNT(*) AS n FROM terms').get() as { n: number }).n),
      ).toBe(19);
    } finally {
      sqlite.close();
    }
    expect(readFileSync(path.join(dir, 'README.md'), 'utf8')).toContain('no personal data');
    // A no-personal-data export may go into the content repository (the daily snapshot).
    expect(() => assertNoPersonalData(dir)).not.toThrow();
    // The restore test (PRD §7.12): it loads into an empty database with the same rows.
    expect(await restoreTest(dir)).toEqual({ ok: true, problems: [] });
  });

  it('the check refuses any personal data that would slip into a no-personal-data export', () => {
    const dir = path.join(temp, 'leak');
    mkdirSync(path.join(dir, 'json'), { recursive: true });
    writeFileSync(path.join(dir, 'json', 'user.json'), '[]');
    expect(() => assertNoPersonalData(dir)).toThrow(/json\/user\.json/);
    rmSync(path.join(dir, 'json', 'user.json'));
    writeFileSync(
      path.join(dir, 'json', 'audit_log.json'),
      JSON.stringify([{ entity_type: 'user', action: 'user.self_delete' }]),
    );
    expect(() => assertNoPersonalData(dir)).toThrow(/audit_log/);
  });
});
