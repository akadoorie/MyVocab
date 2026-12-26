// Worker entry: HTTP (Hono) + scheduled (cron) handlers (PRD §10.3).
import { createApp } from './app';
import { loadConfig } from './config';
import { createContainer } from './container';
import { dailyLimitLogMessage, dailyLimitOf } from './lib/daily-limit';

const app = createApp();

export default {
  fetch: app.fetch,
  /** Hourly (PRD FR-A23): Trash purge, unfinished derived-data rebuilds, usage counter, audit log and expired session cleanup, the Usage page numbers (FR-A83) and the Storage page's daily measurement (D-294). Counts only. */
  async scheduled(_controller, env, ctx) {
    const container = createContainer(env.DB, loadConfig(env));
    ctx.waitUntil(
      container.maintenance
        .hourly()
        .then((result) => console.log(JSON.stringify({ level: 'info', msg: 'cron', ...result })))
        .catch((error: unknown) => {
          // The database's free daily limit (D-304): say so instead of a bare "cron failed".
          const limit = dailyLimitOf(error);
          console.error(
            JSON.stringify({
              level: 'error',
              msg: limit ? `Hourly job: ${dailyLimitLogMessage(limit)}` : 'cron failed',
              name: (error as Error).name,
              ...(limit ? { cause: `d1_daily_${limit === 'reads' ? 'read' : 'write'}_limit` } : {}),
            }),
          );
        }),
    );
  },
} satisfies ExportedHandler<Env>;
