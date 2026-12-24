import { serializeTermsCsv, type ExportTerm } from '@myvocab/core';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Builds the export files (PRD §8.6) from a D1 binding (local or remote, via getPlatformProxy).
 * Owner-run tooling only: it never runs in CI or behind an HTTP endpoint.
 */

/** Table names come from sqlite_master; only plain identifiers are ever interpolated. */
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
function ident(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Unexpected table or column name: ${name}`);
  return `"${name}"`;
}

/** Columns stored as JSON text, written as real JSON in `json/` (PRD §8.1). */
const JSON_COLUMNS: Record<string, readonly string[]> = {
  terms: ['literal', 'literal_same_as_translation'],
  term_meanings: ['hints', 'other_synonyms'],
  term_cards: ['card'],
  app_settings: ['value'],
  audit_log: ['details'],
};

const PAGE = 2000;

export async function listTables(d1: D1Database): Promise<string[]> {
  const { results } = await d1
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'
       ORDER BY name`,
    )
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

/**
 * Tables with personal data, left out by `--no-personal-data` (plan, exports): accounts, sessions,
 * learners' known terms and saved cards, and the usage counters.
 */
export const PERSONAL_TABLES: readonly string[] = [
  'user',
  'session',
  'account',
  'verification',
  'user_known_terms',
  'user_saved_cards',
  'usage_counters',
];
/**
 * Derived tables (PRD §11.2): rebuilt from the content tables, so an export leaves their rows out
 * (their schema stays) and a restore ends with `pnpm db:rebuild-derived`. Reading them twice a day
 * was most of what the backups read (the missing-items table alone has several rows per term).
 */
export const DERIVED_TABLES: readonly string[] = [
  'term_cards',
  'practice_pool',
  'practice_counts',
  'term_gaps',
  'term_search_words',
  'term_derived_pending',
];

/** Audit entries about users and guests (limit hits, account deletion, role, ban and limit changes). */
export const USER_AUDIT_ENTITY_TYPES: readonly string[] = ['usage', 'user'];
const isUserAuditRow = (row: Record<string, unknown>) =>
  USER_AUDIT_ENTITY_TYPES.includes(String(row.entity_type));

/**
 * Every row of a table as stored (no parsing); for the SQLite file and data.sql. A table with rowids
 * is read in pages from the last rowid read: a page by OFFSET reads again every row before it,
 * which D1 counts. A WITHOUT ROWID table has no rowid; those still in an export are small (a page
 * or two), so they are read by OFFSET in primary-key order.
 */
export async function readRawTable(
  d1: D1Database,
  table: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  const hasRowid = await d1
    .prepare(`SELECT rowid FROM ${ident(table)} LIMIT 1`)
    .all()
    .then(
      () => true,
      () => false,
    );
  if (hasRowid) {
    for (let last = Number.MIN_SAFE_INTEGER; ;) {
      const { results } = await d1
        .prepare(
          `SELECT rowid AS "_export_rowid", * FROM ${ident(table)} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
        )
        .bind(last, PAGE)
        .all<Record<string, unknown>>();
      for (const { _export_rowid: rowid, ...row } of results) {
        last = Number(rowid);
        rows.push(row);
      }
      if (results.length < PAGE) break;
    }
    return rows;
  }
  for (let offset = 0; ; offset += PAGE) {
    const { results } = await d1
      .prepare(`SELECT * FROM ${ident(table)} ORDER BY 1, 2 LIMIT ? OFFSET ?`)
      .bind(PAGE, offset)
      .all<Record<string, unknown>>();
    rows.push(...results);
    if (results.length < PAGE) break;
  }
  return rows;
}

/** The rows a no-personal-data export keeps: none of a personal table, no audit entry about users. */
/**
 * Content columns that point at an account. The accounts aren't in a no-personal-data export, so
 * these are left empty, as if the account had been deleted (their `ON DELETE SET NULL`); otherwise
 * the snapshot couldn't be loaded into an empty database (the restore test, PRD §7.12).
 */
const ACCOUNT_COLUMNS: Record<string, readonly string[]> = {
  terms: ['created_by', 'deleted_by'],
  quick_terms: ['created_by'],
  card_flags: ['created_by'],
  meaning_warning_reviews: ['reviewed_by'],
  app_settings: ['updated_by'],
};

export function withoutPersonalData<T extends Record<string, unknown>>(
  table: string,
  rows: T[],
): T[] {
  if (PERSONAL_TABLES.includes(table)) return [];
  if (table === 'audit_log') return rows.filter((r) => !isUserAuditRow(r));
  const columns = ACCOUNT_COLUMNS[table];
  if (!columns) return rows;
  return rows.map((r) => {
    const copy: Record<string, unknown> = { ...r };
    for (const c of columns) if (c in copy) copy[c] = null;
    return copy as T;
  });
}

const sqlValue = (v: unknown): string =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number' || typeof v === 'bigint'
      ? String(v)
      : typeof v === 'boolean'
        ? v
          ? '1'
          : '0'
        : `'${String(v).replace(/'/g, "''")}'`;

/** INSERT statements for a table's rows (a no-personal-data data.sql). */
export function insertStatements(table: string, rows: Record<string, unknown>[]): string {
  return rows
    .map((row) => {
      const cols = Object.keys(row);
      return `INSERT INTO ${ident(table)} (${cols.map(ident).join(', ')}) VALUES (${cols
        .map((c) => sqlValue(row[c]))
        .join(', ')});`;
    })
    .join('\n');
}

/**
 * A ready SQLite database file (plan, exports): the schema from schema.sql, then the rows, written
 * with Node's built-in SQLite module (no extra dependency). It opens in any SQLite tool.
 */
export function buildSqliteFile(
  file: string,
  schemaSql: string,
  tables: { name: string; rows: Record<string, unknown>[] }[],
): void {
  const db = new DatabaseSync(file);
  try {
    // eslint-disable-next-line no-restricted-syntax -- a local SQLite file built from our own schema, not D1
    db.exec('PRAGMA foreign_keys = OFF;');
    // D1's dump may start with a D1-only pragma.
    // eslint-disable-next-line no-restricted-syntax -- a local SQLite file built from our own schema, not D1
    db.exec(schemaSql.replace(/^PRAGMA defer_foreign_keys\s*=\s*\w+;?/gim, ''));
    // eslint-disable-next-line no-restricted-syntax -- a local SQLite file built from our own schema, not D1
    db.exec('BEGIN');
    for (const { name, rows } of tables) {
      for (const row of rows) {
        const cols = Object.keys(row);
        db.prepare(
          `INSERT INTO ${ident(name)} (${cols.map(ident).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        ).run(...cols.map((c) => row[c] as string | number | null));
      }
    }
    // eslint-disable-next-line no-restricted-syntax -- a local SQLite file built from our own schema, not D1
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/**
 * Refuses an export that would carry personal data where none may be (safeguard 5): no file and no
 * row of a personal table, and no audit entry about users, in the JSON, data.sql or the SQLite file.
 */
export function assertNoPersonalData(dir: string): void {
  const problems: string[] = [];
  const json = path.join(dir, 'json');
  if (existsSync(json)) {
    for (const f of readdirSync(json)) {
      const table = f.replace(/\.json$/, '');
      if (PERSONAL_TABLES.includes(table)) problems.push(`json/${f}`);
      if (table === 'audit_log') {
        const rows = JSON.parse(readFileSync(path.join(json, f), 'utf8')) as Record<
          string,
          unknown
        >[];
        if (rows.some(isUserAuditRow)) problems.push('json/audit_log.json (entries about users)');
      }
    }
  }
  const data = path.join(dir, 'sqlite', 'data.sql');
  if (existsSync(data)) {
    const sql = readFileSync(data, 'utf8');
    for (const table of PERSONAL_TABLES) {
      if (new RegExp(`INSERT INTO\\s+"?${table}"?\\s`, 'i').test(sql)) {
        problems.push(`sqlite/data.sql (${table})`);
      }
    }
  }
  const file = path.join(dir, 'sqlite', 'myvocab.sqlite');
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      for (const table of PERSONAL_TABLES) {
        const exists = db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(table);
        const row = exists
          ? (db.prepare(`SELECT COUNT(*) AS n FROM ${ident(table)}`).get() as { n: number })
          : { n: 0 };
        if (Number(row.n) > 0) problems.push(`sqlite/myvocab.sqlite (${table})`);
      }
    } finally {
      db.close();
    }
  }
  if (problems.length > 0) {
    throw new Error(`Refusing the export: personal data found in ${problems.join(', ')}`);
  }
}

export async function countRows(d1: D1Database, table: string): Promise<number> {
  const row = await d1.prepare(`SELECT COUNT(*) AS n FROM ${ident(table)}`).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Every row of a table, JSON text columns parsed, ISO-8601 next to epoch-ms timestamps. */
export async function readTable(d1: D1Database, table: string): Promise<Record<string, unknown>[]> {
  return jsonRows(table, await readRawTable(d1, table));
}

/** Rows as stored, as they are written in `json/`: JSON columns parsed, ISO-8601 timestamps added. */
export function jsonRows(
  table: string,
  rows: Record<string, unknown>[],
): Record<string, unknown>[] {
  return rows.map((row) => transformRow(table, row));
}

function transformRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (JSON_COLUMNS[table]?.includes(key) && typeof value === 'string') {
      try {
        out[key] = JSON.parse(value);
      } catch {
        out[key] = value;
      }
    } else {
      out[key] = value;
    }
    if ((key.endsWith('_at') || key === 'ban_expires') && typeof value === 'number') {
      out[`${key}_iso`] = new Date(value).toISOString();
    }
  }
  return out;
}

type ColumnInfo = { name: string; type: string; notnull: number; pk: number; dflt_value: unknown };
type ForeignKey = { from: string; table: string; to: string; on_delete: string };

export async function describeTable(d1: D1Database, table: string) {
  const [columns, fks] = await Promise.all([
    d1.prepare(`PRAGMA table_info(${ident(table)})`).all<ColumnInfo>(),
    d1.prepare(`PRAGMA foreign_key_list(${ident(table)})`).all<ForeignKey>(),
  ]);
  return { columns: columns.results, foreignKeys: fks.results };
}

/** The live vocabulary (no Trash) in the import format, round-trip safe (PRD §8.3). */
export async function vocabularyCsv(d1: D1Database): Promise<{ csv: string; terms: number }> {
  const [langs, termRows, linkRows, glossRows] = await Promise.all([
    d1.prepare('SELECT code FROM languages ORDER BY sort_order, code').all<{ code: string }>(),
    d1
      .prepare(
        `SELECT t.id, t.lang, t.text, t.is_card, t.awaiting_approval, t.in_sample_set, t.literal, t.literal_same_as_translation,
                (SELECT json_group_array(slug) FROM (
                   SELECT c.slug FROM term_topics tt JOIN topics c ON c.id = tt.topic_id
                   WHERE tt.term_id = t.id ORDER BY c.slug)) AS topics
         FROM terms t WHERE t.deleted_at IS NULL ORDER BY t.created_at, t.id`,
      )
      .all<{
        id: string;
        lang: string;
        text: string;
        is_card: number;
        awaiting_approval: number;
        in_sample_set: number;
        literal: string;
        literal_same_as_translation: string;
        topics: string;
      }>(),
    d1
      .prepare(
        `SELECT tm.term_id, tm.meaning_id, tm.position_in_meaning, tm.hints, tm.other_synonyms
         FROM term_meanings tm JOIN terms t ON t.id = tm.term_id AND t.deleted_at IS NULL
         ORDER BY tm.term_id, tm.position_in_term`,
      )
      .all<{
        term_id: string;
        meaning_id: string;
        position_in_meaning: number;
        hints: string;
        other_synonyms: string;
      }>(),
    d1
      .prepare('SELECT meaning_id, lang, text FROM meaning_glosses')
      .all<{ meaning_id: string; lang: string; text: string }>(),
  ]);
  const glosses = new Map<string, Record<string, string>>();
  for (const e of glossRows.results) {
    const m = glosses.get(e.meaning_id) ?? {};
    m[e.lang] = e.text;
    glosses.set(e.meaning_id, m);
  }
  const links = new Map<string, ExportTerm['meanings'][number][]>();
  for (const l of linkRows.results) {
    const list = links.get(l.term_id) ?? [];
    list.push({
      meaningId: l.meaning_id,
      positionInMeaning: l.position_in_meaning,
      glosses: glosses.get(l.meaning_id) ?? {},
      hints: JSON.parse(l.hints) as string[],
      otherSynonyms: JSON.parse(l.other_synonyms) as string[],
    });
    links.set(l.term_id, list);
  }
  const terms: ExportTerm[] = termRows.results.map((r) => ({
    lang: r.lang,
    text: r.text,
    isCard: r.is_card === 1,
    awaitingApproval: r.awaiting_approval === 1,
    inSampleSet: r.in_sample_set === 1,
    topics: JSON.parse(r.topics) as string[],
    literal: JSON.parse(r.literal) as Record<string, string[]>,
    literalSameAsTranslation: JSON.parse(r.literal_same_as_translation) as string[],
    meanings: links.get(r.id) ?? [],
  }));
  return {
    csv: serializeTermsCsv(
      terms,
      langs.results.map((l) => l.code),
    ),
    terms: terms.length,
  };
}

/** CREATE statements of every table and index, from the database itself (tables first). */
export async function schemaSql(d1: D1Database): Promise<string> {
  const { results } = await d1
    .prepare(
      `SELECT sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
         AND name <> 'd1_migrations' AND tbl_name <> 'd1_migrations'
       ORDER BY type = 'table' DESC, name`,
    )
    .all<{ sql: string }>();
  return `${results.map((r) => `${r.sql};`).join('\n')}\n`;
}

export async function schemaVersion(d1: D1Database): Promise<string | null> {
  const row = await d1
    .prepare('SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1')
    .first<{ name: string }>()
    .catch(() => null);
  return row?.name ?? null;
}

const TABLE_NOTES: Record<string, string> = {
  languages:
    "Languages (data-driven). `dir` is the text direction, `script` the ISO 15924 script. `label_*` are the card's labels in this language (null = the English one is shown).",
  topics:
    'Topics. Terms link to them through `term_topics`. `builtin` = "Other": the terms with no topic (it has no `term_topics` rows).',
  terms:
    'One row per term (a word, expression or idiom in one language), with a UUID. `literal` is `{ "<lang>": [entries] }` (word for word); `literal_same_as_translation` lists the languages whose translation is also literal. `is_card` = shown in practices; `awaiting_approval` = added by an agent, not yet approved. `deleted_at` set = in Trash.',
  meanings:
    'One row per meaning (UUID). Terms of every language attach to it through `term_meanings`.',
  meaning_glosses: 'A meaning described in one language (optional; one per meaning per language).',
  term_meanings:
    'Term ↔ meaning links: the order of a term’s meanings (`position_in_term`) and of the terms in a meaning (`position_in_meaning`); `hints` and `other_synonyms` belong to the term in that meaning.',
  term_topics: 'Term ↔ topic links (many-to-many).',
  user_known_terms:
    'Which user knows which term in which direction (`lang_target`); hides it only there.',
  user_saved_cards: 'Cards a user saved (term + `lang_target`). Personal data.',
  term_cards:
    'Derived: the ready card of each term per target language. Not exported (rebuilt from the tables above).',
  practice_pool:
    'Derived: playable cards per direction and topic, with random keys for picking. Not exported.',
  practice_counts:
    'Derived: how many playable cards per direction, topic and sample set. Not exported.',
  term_gaps:
    'Derived: what each term is missing (translation, gloss, hints) per language. Not exported.',
  term_search_words:
    'Derived: the words of each term and its translations, for admin search. Not exported.',
  term_derived_pending: 'Terms whose derived rows are waiting to be rebuilt. Not exported.',
  usage_counters: 'Anti-scraping counters (hashed IPs or user ids; never raw IPs). Kept 48 hours.',
  app_settings: 'Runtime settings (`value` is JSON).',
  audit_log: 'Append-only history of admin actions; `details` holds before/after and snapshots.',
  user: 'Accounts (Better Auth): Google sign-in identity, role, ban fields and saved-cards limit. Personal data.',
  session: 'Sign-in sessions (Better Auth). Personal data.',
  account: 'Linked Google accounts (Better Auth). No tokens are stored.',
  verification: 'Short-lived verification records (Better Auth).',
};

export async function exportReadme(
  d1: D1Database,
  tables: readonly string[],
  meta: {
    exportedAt: string;
    source: string;
    schemaVersion: string | null;
    noPersonalData?: boolean;
  },
): Promise<string> {
  const lines: string[] = [
    '# FlipGloss database export',
    '',
    `Exported ${meta.exportedAt} from the **${meta.source}** database (schema ${meta.schemaVersion ?? 'unknown'}).`,
    '',
    ...(meta.noPersonalData
      ? [
          '> This export has **no personal data**: the tables of accounts, sessions, known terms, saved cards',
          '> and usage counters are empty, and audit entries about users are left out.',
        ]
      : [
          '> ⚠️ This export contains **personal data** (user emails, names, sessions). Keep it private. Never',
          '> commit it to a public repository. Only a no-personal-data export (`pnpm db:export',
          '> --no-personal-data`) or the content-only CSV belongs in the private content repository.',
        ]),
    '',
    '## Files',
    '',
    '| Path | What it is |',
    '|---|---|',
    '| `manifest.json` | Export time, app version, schema version (last migration) and row counts per table |',
    '| `sqlite/schema.sql` | `CREATE TABLE` / `CREATE INDEX` statements (SQLite / D1 dialect) |',
    '| `sqlite/data.sql` | `INSERT` statements for every row (the derived tables below are left empty) |',
    '| `sqlite/myvocab.sqlite` | A ready SQLite database with the schema and every exported row: open it in any SQLite tool |',
    '| `json/<table>.json` | One file per table: an array of row objects. JSON columns are real JSON; every epoch-ms timestamp `x_at` has an ISO-8601 copy `x_at_iso` |',
    '| `csv/vocabulary.csv` | The live vocabulary (no Trash) in the FlipGloss import format (UTF-8 with BOM) |',
    '',
    '## Load into SQLite or D1',
    '',
    '```sh',
    'sqlite3 myvocab.db < sqlite/schema.sql',
    'sqlite3 myvocab.db < sqlite/data.sql',
    '# or, into a D1 database:',
    'wrangler d1 execute <database> --remote --file sqlite/schema.sql',
    'wrangler d1 execute <database> --remote --file sqlite/data.sql',
    '```',
    '',
    `The derived tables (${DERIVED_TABLES.map((t) => `\`${t}\``).join(', ')}) are rebuilt from the others,`,
    'so they are not in the export. After loading into FlipGloss, run `pnpm db:rebuild-derived` (with',
    '`--remote` for the live database): until then practices find no cards and the admin filters are empty.',
    '',
    '## Load into PostgreSQL (worked example)',
    '',
    'Create the tables you need (lists as `jsonb`), then load the JSON files with a short Node script:',
    '',
    '```sql',
    'CREATE TABLE languages (code text PRIMARY KEY, name text NOT NULL, native_name text NOT NULL, name_he text NOT NULL,',
    '  dir text NOT NULL, script text NOT NULL, is_active boolean NOT NULL, sort_order int NOT NULL,',
    '  label_translation text, label_translation_also_literal text, label_gloss text, label_literal text,',
    '  label_synonyms text, label_no_synonyms text, label_no_hints text);',
    'CREATE TABLE topics (id int PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL, name_he text,',
    '  is_active boolean NOT NULL, sort_order int NOT NULL, excludes_topic_id int, builtin boolean NOT NULL,',
    '  created_at bigint, updated_at bigint);',
    'CREATE TABLE terms (id uuid PRIMARY KEY, lang text NOT NULL REFERENCES languages(code), text text NOT NULL,',
    '  normalized_text text NOT NULL, letters_text text NOT NULL, is_card boolean NOT NULL, awaiting_approval boolean NOT NULL,',
    '  in_sample_set boolean NOT NULL, literal jsonb NOT NULL, literal_same_as_translation jsonb NOT NULL,',
    '  meaning_count int NOT NULL, version int NOT NULL, created_at bigint, updated_at bigint, deleted_at bigint);',
    'CREATE TABLE meanings (id uuid PRIMARY KEY, version int NOT NULL, created_at bigint, updated_at bigint);',
    'CREATE TABLE meaning_glosses (meaning_id uuid REFERENCES meanings(id) ON DELETE CASCADE,',
    '  lang text NOT NULL, text text NOT NULL, PRIMARY KEY (meaning_id, lang));',
    'CREATE TABLE term_meanings (term_id uuid REFERENCES terms(id) ON DELETE CASCADE,',
    '  meaning_id uuid REFERENCES meanings(id) ON DELETE CASCADE, position_in_term int NOT NULL,',
    '  position_in_meaning int NOT NULL, hints jsonb NOT NULL, other_synonyms jsonb NOT NULL,',
    '  PRIMARY KEY (term_id, meaning_id));',
    'CREATE TABLE term_topics (term_id uuid REFERENCES terms(id) ON DELETE CASCADE,',
    '  topic_id int REFERENCES topics(id), PRIMARY KEY (term_id, topic_id));',
    '```',
    '',
    '```js',
    '// load.mjs: npm install pg, then: DATABASE_URL=postgres://… node load.mjs',
    "import { readFileSync } from 'node:fs';",
    "import pg from 'pg';",
    'const db = new pg.Client({ connectionString: process.env.DATABASE_URL });',
    'await db.connect();',
    "const rows = (t) => JSON.parse(readFileSync(`json/${t}.json`, 'utf8'));",
    "for (const l of rows('languages'))",
    "  await db.query('INSERT INTO languages VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',",
    '    [l.code, l.name, l.native_name, l.name_he, l.dir, l.script, l.is_active === 1, l.sort_order, l.label_translation,',
    '     l.label_translation_also_literal, l.label_gloss, l.label_literal, l.label_synonyms, l.label_no_synonyms,',
    '     l.label_no_hints]);',
    "for (const c of rows('topics'))",
    "  await db.query('INSERT INTO topics VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',",
    '    [c.id, c.slug, c.name, c.name_he, c.is_active === 1, c.sort_order, c.excludes_topic_id, c.builtin === 1,',
    '     c.created_at, c.updated_at]);',
    "for (const t of rows('terms'))",
    "  await db.query('INSERT INTO terms VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)', [",
    '    t.id, t.lang, t.text, t.normalized_text, t.letters_text, t.is_card === 1, t.awaiting_approval === 1, t.in_sample_set === 1,',
    '    JSON.stringify(t.literal), JSON.stringify(t.literal_same_as_translation), t.meaning_count, t.version,',
    '    t.created_at, t.updated_at, t.deleted_at]);',
    "for (const m of rows('meanings'))",
    "  await db.query('INSERT INTO meanings VALUES ($1,$2,$3,$4)', [m.id, m.version, m.created_at, m.updated_at]);",
    "for (const e of rows('meaning_glosses'))",
    "  await db.query('INSERT INTO meaning_glosses VALUES ($1,$2,$3)', [e.meaning_id, e.lang, e.text]);",
    "for (const l of rows('term_meanings'))",
    "  await db.query('INSERT INTO term_meanings VALUES ($1,$2,$3,$4,$5,$6)', [l.term_id, l.meaning_id,",
    '    l.position_in_term, l.position_in_meaning, JSON.stringify(l.hints), JSON.stringify(l.other_synonyms)]);',
    "for (const tt of rows('term_topics'))",
    "  await db.query('INSERT INTO term_topics VALUES ($1,$2)', [tt.term_id, tt.topic_id]);",
    'await db.end();',
    '```',
    '',
    '## Tables',
    '',
  ];
  for (const table of tables) {
    const { columns, foreignKeys } = await describeTable(d1, table);
    lines.push(`### \`${table}\``, '');
    if (TABLE_NOTES[table]) lines.push(TABLE_NOTES[table], '');
    lines.push('| Column | Type | Null | Key | References |', '|---|---|---|---|---|');
    for (const c of columns) {
      const fk = foreignKeys.find((f) => f.from === c.name);
      lines.push(
        `| \`${c.name}\` | ${c.type || 'ANY'} | ${c.notnull ? 'no' : 'yes'} | ${c.pk ? 'PK' : ''} | ${
          fk ? `\`${fk.table}.${fk.to}\` (on delete ${fk.on_delete.toLowerCase()})` : ''
        } |`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
