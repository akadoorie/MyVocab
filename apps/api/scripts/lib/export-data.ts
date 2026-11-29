import { serializeTermsCsv, type ExportTerm } from '@myvocab/core';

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

export async function countRows(d1: D1Database, table: string): Promise<number> {
  const row = await d1.prepare(`SELECT COUNT(*) AS n FROM ${ident(table)}`).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Every row of a table, JSON text columns parsed, ISO-8601 next to epoch-ms timestamps. */
export async function readTable(d1: D1Database, table: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { results } = await d1
      .prepare(`SELECT * FROM ${ident(table)} ORDER BY rowid LIMIT ? OFFSET ?`)
      .bind(PAGE, offset)
      .all<Record<string, unknown>>()
      .catch(async () =>
        // WITHOUT ROWID tables have no rowid: order by their primary key (first column).
        d1
          .prepare(`SELECT * FROM ${ident(table)} ORDER BY 1, 2 LIMIT ? OFFSET ?`)
          .bind(PAGE, offset)
          .all<Record<string, unknown>>(),
      );
    for (const row of results) rows.push(transformRow(table, row));
    if (results.length < PAGE) break;
  }
  return rows;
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
  const [langs, termRows, linkRows, explanationRows] = await Promise.all([
    d1.prepare('SELECT code FROM languages ORDER BY sort_order, code').all<{ code: string }>(),
    d1
      .prepare(
        `SELECT t.id, t.lang, t.text, t.is_card, t.in_sample_set, t.literal, t.literal_same_as_translation,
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
      .prepare('SELECT meaning_id, lang, text FROM meaning_explanations')
      .all<{ meaning_id: string; lang: string; text: string }>(),
  ]);
  const explanations = new Map<string, Record<string, string>>();
  for (const e of explanationRows.results) {
    const m = explanations.get(e.meaning_id) ?? {};
    m[e.lang] = e.text;
    explanations.set(e.meaning_id, m);
  }
  const links = new Map<string, ExportTerm['meanings'][number][]>();
  for (const l of linkRows.results) {
    const list = links.get(l.term_id) ?? [];
    list.push({
      meaningId: l.meaning_id,
      positionInMeaning: l.position_in_meaning,
      explanations: explanations.get(l.meaning_id) ?? {},
      hints: JSON.parse(l.hints) as string[],
      otherSynonyms: JSON.parse(l.other_synonyms) as string[],
    });
    links.set(l.term_id, list);
  }
  const terms: ExportTerm[] = termRows.results.map((r) => ({
    lang: r.lang,
    text: r.text,
    isCard: r.is_card === 1,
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

export async function schemaVersion(d1: D1Database): Promise<string | null> {
  const row = await d1
    .prepare('SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1')
    .first<{ name: string }>()
    .catch(() => null);
  return row?.name ?? null;
}

const TABLE_NOTES: Record<string, string> = {
  languages: 'Languages (data-driven). `dir` is the text direction, `script` the ISO 15924 script.',
  topics: 'Topics. Terms link to them through `term_topics`.',
  terms:
    'One row per term (a word, expression or idiom in one language), with a UUID. `literal` is `{ "<lang>": [entries] }` (word for word); `literal_same_as_translation` lists the languages whose translation is also literal. `is_card` = shown in practices; `awaiting_approval` = added by an agent, not yet approved. `deleted_at` set = in Trash.',
  meanings:
    'One row per meaning (UUID). Terms of every language attach to it through `term_meanings`.',
  meaning_explanations:
    'A meaning described in one language (optional; one per meaning per language).',
  term_meanings:
    'Term ↔ meaning links: the order of a term’s meanings (`position_in_term`) and of the terms in a meaning (`position_in_meaning`); `hints` and `other_synonyms` belong to the term in that meaning.',
  term_topics: 'Term ↔ topic links (many-to-many).',
  user_known_terms:
    'Which user knows which term in which direction (`lang_target`); hides it only there.',
  user_saved_cards: 'Cards a user saved (term + `lang_target`). Personal data.',
  term_cards:
    'Derived: the ready card of each term per target language (rebuilt from the tables above).',
  practice_pool: 'Derived: playable cards per direction and topic, with random keys for picking.',
  practice_counts: 'Derived: how many playable cards per direction, topic and sample set.',
  term_gaps: 'Derived: what each term is missing (translation, explanation, hints) per language.',
  term_search_words: 'Derived: the words of each term and its translations, for admin search.',
  term_derived_pending: 'Terms whose derived rows are waiting to be rebuilt.',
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
  meta: { exportedAt: string; source: string; schemaVersion: string | null },
): Promise<string> {
  const lines: string[] = [
    '# MyVocab database export',
    '',
    `Exported ${meta.exportedAt} from the **${meta.source}** database (schema ${meta.schemaVersion ?? 'unknown'}).`,
    '',
    '> ⚠️ This export contains **personal data** (user emails, names, sessions). Keep it private. Never commit',
    '> it to a public repository. Only the content-only CSV (`pnpm db:export --content-only`) belongs in the',
    '> private content repository.',
    '',
    '## Files',
    '',
    '| Path | What it is |',
    '|---|---|',
    '| `manifest.json` | Export time, app version, schema version (last migration) and row counts per table |',
    '| `sqlite/schema.sql` | `CREATE TABLE` / `CREATE INDEX` statements (SQLite / D1 dialect) |',
    '| `sqlite/data.sql` | `INSERT` statements for every row (from `wrangler d1 export`) |',
    '| `json/<table>.json` | One file per table: an array of row objects. JSON columns are real JSON; every epoch-ms timestamp `x_at` has an ISO-8601 copy `x_at_iso` |',
    '| `csv/vocabulary.csv` | The live vocabulary (no Trash) in the MyVocab import format (UTF-8 with BOM) |',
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
    '## Load into PostgreSQL (worked example)',
    '',
    'Create the tables you need (lists as `jsonb`), then load the JSON files with a short Node script:',
    '',
    '```sql',
    'CREATE TABLE languages (code text PRIMARY KEY, name text NOT NULL, native_name text NOT NULL,',
    '  dir text NOT NULL, script text NOT NULL, is_active boolean NOT NULL, sort_order int NOT NULL);',
    'CREATE TABLE topics (id int PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL, name_he text,',
    '  is_active boolean NOT NULL, sort_order int NOT NULL, excludes_topic_id int,',
    '  created_at bigint, updated_at bigint);',
    'CREATE TABLE terms (id uuid PRIMARY KEY, lang text NOT NULL REFERENCES languages(code), text text NOT NULL,',
    '  normalized_text text NOT NULL, is_card boolean NOT NULL, awaiting_approval boolean NOT NULL,',
    '  in_sample_set boolean NOT NULL, literal jsonb NOT NULL, literal_same_as_translation jsonb NOT NULL,',
    '  meaning_count int NOT NULL, version int NOT NULL, created_at bigint, updated_at bigint, deleted_at bigint);',
    'CREATE TABLE meanings (id uuid PRIMARY KEY, version int NOT NULL, created_at bigint, updated_at bigint);',
    'CREATE TABLE meaning_explanations (meaning_id uuid REFERENCES meanings(id) ON DELETE CASCADE,',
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
    "  await db.query('INSERT INTO languages VALUES ($1,$2,$3,$4,$5,$6,$7)',",
    '    [l.code, l.name, l.native_name, l.dir, l.script, l.is_active === 1, l.sort_order]);',
    "for (const c of rows('topics'))",
    "  await db.query('INSERT INTO topics VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',",
    '    [c.id, c.slug, c.name, c.name_he, c.is_active === 1, c.sort_order, c.excludes_topic_id, c.created_at, c.updated_at]);',
    "for (const t of rows('terms'))",
    "  await db.query('INSERT INTO terms VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)', [",
    '    t.id, t.lang, t.text, t.normalized_text, t.is_card === 1, t.awaiting_approval === 1, t.in_sample_set === 1,',
    '    JSON.stringify(t.literal), JSON.stringify(t.literal_same_as_translation), t.meaning_count, t.version,',
    '    t.created_at, t.updated_at, t.deleted_at]);',
    "for (const m of rows('meanings'))",
    "  await db.query('INSERT INTO meanings VALUES ($1,$2,$3,$4)', [m.id, m.version, m.created_at, m.updated_at]);",
    "for (const e of rows('meaning_explanations'))",
    "  await db.query('INSERT INTO meaning_explanations VALUES ($1,$2,$3)', [e.meaning_id, e.lang, e.text]);",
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
