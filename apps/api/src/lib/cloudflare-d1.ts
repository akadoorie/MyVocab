/**
 * D1 Time Travel (PRD §7.12): asks Cloudflare for the restore point ("bookmark") at a moment, which
 * confirms the database can be restored that far back. Read-only; uses the analytics token, which
 * then needs "D1: Read" as well. Errors carry no token and no account id.
 */
export interface TimeTravel {
  /** True when Cloudflare has a restore point at `timestamp` (ms). */
  hasRestorePoint(timestamp: number): Promise<boolean>;
}

const TIMEOUT_MS = 5000;

export class CloudflareTimeTravel implements TimeTravel {
  constructor(
    private readonly accountId: string,
    private readonly databaseId: string,
    private readonly token: string,
    // Called through a wrapper: Workers refuse `fetch` called as another object's method.
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  async hasRestorePoint(timestamp: number): Promise<boolean> {
    const url =
      `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/d1/database/` +
      `${this.databaseId}/time_travel/bookmark?timestamp=${encodeURIComponent(new Date(timestamp).toISOString())}`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new Error(`time travel request failed: ${(error as Error).name}`, { cause: error });
    }
    if (!res.ok) throw new Error(`time travel: HTTP ${res.status}`);
    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      result?: { bookmark?: string } | null;
    } | null;
    return body?.success === true && typeof body.result?.bookmark === 'string';
  }
}
