import type { AdminLogs, adminLogsQuerySchema } from '@myvocab/contracts';
import type { z } from 'zod';
import type { WorkerLogs } from '../lib/cloudflare-logs';

/**
 * The Logs page (PRD §7.13, D-216): Cloudflare's Worker logs, read on each view (no cache: the page
 * is for what just happened). Nothing is stored in D1.
 */
export class LogsService {
  constructor(
    /** null when the analytics token isn't configured. */
    private readonly logs: WorkerLogs | null,
  ) {}

  async report(q: z.output<typeof adminLogsQuerySchema>): Promise<AdminLogs> {
    if (!this.logs) return { configured: false, entries: [], truncated: false };
    const result = await this.logs.query(
      q.ray ? { ray: q.ray } : { range: q.range, problems: q.problems },
    );
    return { configured: true, ...result };
  }
}
