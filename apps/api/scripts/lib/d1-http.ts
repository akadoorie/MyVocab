/**
 * The production database through Cloudflare's D1 REST API (`/query`), for exports run with an API
 * token (the private repo's `Backups` workflow, PRD §7.12). Wrangler's remote bindings would need a
 * token that can also manage Workers; this needs D1 permissions only. It implements the small part
 * of D1Database the export uses: prepare → bind → all / first. Errors never contain the token.
 */
type Row = Record<string, unknown>;

const RETRIES = 2;

export class D1Http {
  constructor(
    private readonly accountId: string,
    private readonly databaseId: string,
    private readonly token: string,
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  prepare(sql: string): D1HttpStatement {
    return new D1HttpStatement(this, sql, []);
  }

  /** One statement's rows. */
  async query(sql: string, params: readonly unknown[]): Promise<Row[]> {
    const url =
      `https://api.cloudflare.com/client/v4/accounts/${this.accountId}` +
      `/d1/database/${this.databaseId}/query`;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetcher(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params }),
        signal: AbortSignal.timeout(30_000),
      });
      // Busy or briefly unavailable: try again after a short wait.
      if ((res.status === 429 || res.status >= 500) && attempt < RETRIES) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      const body = (await res.json().catch(() => null)) as {
        success?: boolean;
        errors?: { code?: number; message?: string }[];
        result?: { results?: Row[]; success?: boolean }[];
      } | null;
      if (!res.ok || !body?.success) {
        const e = body?.errors?.[0];
        const why = e ? `${e.code ?? ''} ${e.message ?? ''}`.trim() : `HTTP ${res.status}`;
        // The message names neither the token nor the account.
        throw new Error(`D1 API: ${why.split(this.accountId).join('<account>')}`.slice(0, 300));
      }
      return body.result?.[0]?.results ?? [];
    }
  }

  /** Lets the export pass this where it expects a D1 binding (only the methods above are used). */
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
}

class D1HttpStatement {
  constructor(
    private readonly db: D1Http,
    private readonly sql: string,
    private readonly params: readonly unknown[],
  ) {}

  bind(...params: unknown[]): D1HttpStatement {
    return new D1HttpStatement(this.db, this.sql, params);
  }

  async all<T = Row>(): Promise<{ results: T[] }> {
    return { results: (await this.db.query(this.sql, this.params)) as T[] };
  }

  async first<T = Row>(): Promise<T | null> {
    return ((await this.db.query(this.sql, this.params))[0] as T | undefined) ?? null;
  }
}

/**
 * With CLOUDFLARE_API_TOKEN set (GitHub Actions), production is read through the REST API;
 * otherwise null (the owner's computer uses wrangler's login and remote bindings, as before).
 */
export function d1HttpFromEnv(databaseId: string | undefined): D1Http | null {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) return null;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!account)
    throw new Error('CLOUDFLARE_ACCOUNT_ID is not set (needed with CLOUDFLARE_API_TOKEN)');
  if (!databaseId) throw new Error('No database id (CF_D1_DATABASE_ID in wrangler.jsonc)');
  return new D1Http(account, databaseId, token);
}
