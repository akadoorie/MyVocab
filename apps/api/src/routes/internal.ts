import { backupReportSchema, storageReportSchema } from '@myvocab/contracts';
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../app';
import { verifyReport } from '../lib/report-signature';
import { parseOrThrow } from '../lib/validate';
import { burstLimit, ipKey } from '../middleware/burst-limit';
import { ForbiddenError, NotFoundError, ValidationError } from '../middleware/errors';

/** Reports are tiny: anything bigger is refused before it is read as JSON. */
const MAX_REPORT_BYTES = 8 * 1024;
/** A storage report lists folders and artifact kinds of a few repositories (at most 50 each). */
const MAX_STORAGE_REPORT_BYTES = 32 * 1024;

/**
 * Server-to-server reports (PRD §7.12). Not for browsers: no session, no Origin; each report is
 * signed with BACKUP_REPORT_SECRET (lib/report-signature.ts). Without the secret the route doesn't
 * exist. Reports hold numbers, ids and a status only, never content.
 */
/** The signed report's JSON, after its size and signature are checked. */
async function signedJson(c: Context<AppEnv>, maxBytes: number): Promise<unknown> {
  const secret = c.get('config').BACKUP_REPORT_SECRET;
  if (!secret) throw new NotFoundError();
  const body = await c.req.text();
  if (body.length > maxBytes) throw new ValidationError('Report too large');
  const ok = await verifyReport(
    secret,
    c.req.header('X-Report-Timestamp'),
    c.req.header('X-Report-Signature'),
    body,
    Date.now(),
  );
  if (!ok) throw new ForbiddenError('Invalid signature');
  try {
    return JSON.parse(body);
  } catch {
    throw new ValidationError('Invalid JSON');
  }
}

export const internalRoutes = new Hono<AppEnv>()
  .post('/backups', burstLimit('RL_ADMIN', ipKey), async (c) => {
    const json = await signedJson(c, MAX_REPORT_BYTES);
    await c.get('container').backups.record(parseOrThrow(backupReportSchema, json));
    return c.body(null, 204);
  })
  // The GitHub repositories' sizes (D-294), from the same workflow once a day.
  .post('/storage', burstLimit('RL_ADMIN', ipKey), async (c) => {
    const json = await signedJson(c, MAX_STORAGE_REPORT_BYTES);
    await c.get('container').storage.record(parseOrThrow(storageReportSchema, json));
    return c.body(null, 204);
  });
