import type { TableSize } from '@myvocab/core';
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { storageDaily } from '../../db/schema';
import type { StorageDay, StorageRepository, StorageSource } from '../interfaces';

/**
 * Estimates each table's size from its data (D-294). D1 has no `dbstat` (the page-level sizes), so
 * this adds up what SQLite stores for every value (integers by their size, text and blobs by their
 * bytes) plus each row's and each index entry's overhead. The database's own size comes from D1;
 * the rest (free pages, page headers) is shown as one remainder.
 *
 * A few statements whatever the number of tables (the free plan allows 50 queries per run): the
 * columns and the indexes, then SELECTs that each measure many tables at once (scalar subqueries in
 * a json_object, as D1 refuses a long UNION ALL), as many as a statement's length allows.
 */

/** Per row: its cell pointer, size and rowid; per index entry: the same and its key's rowid. */
const ROW_OVERHEAD = 9;
const INDEX_OVERHEAD = 9;
/** json_object takes at most 127 arguments: 2 per table. */
const TABLES_PER_STATEMENT = 60;
/** D1 refuses a statement over 100 KB: tables are measured in statements below this. */
const MAX_STATEMENT_CHARS = 90_000;

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;

/**
 * The bytes SQLite stores for one value, kept short (a statement may be 100 KB at most): text and
 * blobs by their bytes, an integer by about half its digits (SQLite stores 0–8 bytes by size).
 */
function valueBytes(column: string): string {
  const c = quote(column);
  return `COALESCE(CASE typeof(${c}) WHEN 'integer' THEN (length(${c})+1)/2 ELSE length(CAST(${c} AS BLOB)) END,0)`;
}

type IndexInfo = { columns: (string | null)[]; where: string | null };

/** One table's [rows, bytes] as a SQL expression. Exported for tests. */
export function tableSizeSql(table: string, columns: string[], indexes: IndexInfo[]): string {
  const row = `${columns.length + ROW_OVERHEAD}+${columns.map(valueBytes).join('+') || '0'}`;
  const parts = [`TOTAL(${row})`];
  for (const index of indexes) {
    // An expression in the key (no column name) counts as 8 bytes.
    const key = index.columns.map((c) => (c === null ? '8' : valueBytes(c))).join('+') || '0';
    const entry = `${index.columns.length + INDEX_OVERHEAD}+${key}`;
    parts.push(
      index.where ? `TOTAL(CASE WHEN ${index.where} THEN ${entry} END)` : `TOTAL(${entry})`,
    );
  }
  return `(SELECT json_array(COUNT(*), ${parts.join('+')}) FROM ${quote(table)})`;
}

/** The condition of a partial index ("… WHERE deleted_at IS NULL"), from its CREATE statement. */
export function partialWhere(createSql: string | null): string | null {
  if (!createSql) return null;
  const m = /\sWHERE\s([\s\S]+)$/i.exec(createSql.trim());
  return m ? m[1]!.trim() : null;
}

/** Tables D1 keeps for itself and refuses to read; SQLite's own. */
const HIDDEN = `m.name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'`;

export class D1StorageRepository implements StorageRepository {
  constructor(
    private readonly db: Db,
    private readonly d1: D1Database,
  ) {}

  async measureTables(): Promise<TableSize[]> {
    const [cols, idx] = await this.d1.batch<Record<string, unknown>>([
      this.d1.prepare(
        `SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p
         WHERE m.type = 'table' AND ${HIDDEN} ORDER BY m.name, p.cid`,
      ),
      // A WITHOUT ROWID table's primary key is the table itself, not an index.
      this.d1.prepare(
        `SELECT m.name AS t, l.name AS i, ii.name AS c, l.partial AS partial, s.sql AS sql
         FROM sqlite_master m JOIN pragma_index_list(m.name) l JOIN pragma_index_info(l.name) ii
         LEFT JOIN sqlite_master s ON s.type = 'index' AND s.name = l.name
         WHERE m.type = 'table' AND ${HIDDEN}
           AND NOT (l.origin = 'pk' AND m.sql LIKE '%WITHOUT ROWID%')
         ORDER BY m.name, l.name, ii.seqno`,
      ),
    ]);
    const columns = new Map<string, string[]>();
    for (const r of cols!.results) {
      const t = String(r.t);
      columns.set(t, [...(columns.get(t) ?? []), String(r.c)]);
    }
    const indexes = new Map<string, Map<string, IndexInfo>>();
    for (const r of idx!.results) {
      const t = String(r.t);
      const byName = indexes.get(t) ?? indexes.set(t, new Map()).get(t)!;
      const i = String(r.i);
      const info =
        byName.get(i) ??
        byName
          .set(i, { columns: [], where: r.partial ? partialWhere(r.sql as string | null) : null })
          .get(i)!;
      info.columns.push(r.c === null ? null : String(r.c));
    }
    const statements: D1PreparedStatement[] = [];
    let args: string[] = [];
    let chars = 0;
    const flush = () => {
      if (args.length === 0) return;
      statements.push(this.d1.prepare(`SELECT json_object(${args.join(', ')}) AS sizes`));
      args = [];
      chars = 0;
    };
    for (const [table, cols] of columns) {
      const arg = `${literal(table)}, ${tableSizeSql(table, cols, [...(indexes.get(table)?.values() ?? [])])}`;
      if (args.length >= TABLES_PER_STATEMENT || chars + arg.length > MAX_STATEMENT_CHARS) flush();
      args.push(arg);
      chars += arg.length + 2;
    }
    flush();
    if (statements.length === 0) return [];
    const results = await this.d1.batch<{ sizes: string }>(statements);
    const sizes: TableSize[] = [];
    for (const res of results) {
      const parsed = JSON.parse(res.results[0]?.sizes ?? '{}') as Record<string, [number, number]>;
      for (const [table, [rows, bytes]] of Object.entries(parsed)) {
        sizes.push({ table, rows, bytes: Math.round(bytes) });
      }
    }
    return sizes;
  }

  async save(day: StorageDay): Promise<void> {
    await this.db
      .insert(storageDaily)
      .values(day)
      .onConflictDoUpdate({
        target: [storageDaily.day, storageDaily.source],
        set: { measuredAt: day.measuredAt, data: day.data },
      });
  }

  async since(source: StorageSource, sinceDay: string): Promise<StorageDay[]> {
    const rows = await this.db
      .select()
      .from(storageDaily)
      .where(and(eq(storageDaily.source, source), gte(storageDaily.day, sinceDay)))
      .orderBy(asc(storageDaily.day))
      .all();
    return rows.map((r) => ({ ...r, source: r.source }));
  }

  async prune(beforeDay: string): Promise<void> {
    await this.db.delete(storageDaily).where(lt(storageDaily.day, beforeDay));
  }
}
