import { backupReportSchema } from '@myvocab/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { verifyReport } from '../lib/report-signature';
import { parseOrThrow } from '../lib/validate';
import { burstLimit, ipKey } from '../middleware/burst-limit';
import { ForbiddenError, NotFoundError, ValidationError } from '../middleware/errors';

/** Reports are tiny: anything bigger is refused before it is read as JSON. */
const MAX_REPORT_BYTES = 8 * 1024;

/**
 * Server-to-server reports (PRD §7.12). Not for browsers: no session, no Origin; each report is
 * signed with BACKUP_REPORT_SECRET (lib/report-signature.ts). Without the secret the route doesn't
 * exist. Reports hold numbers, ids and a status only, never content.
 */
export const internalRoutes = new Hono<AppEnv>().post(
  '/backups',
  burstLimit('RL_ADMIN', ipKey),
  async (c) => {
    const secret = c.get('config').BACKUP_REPORT_SECRET;
    if (!secret) throw new NotFoundError();
    const body = await c.req.text();
    if (body.length > MAX_REPORT_BYTES) throw new ValidationError('Report too large');
    const ok = await verifyReport(
      secret,
      c.req.header('X-Report-Timestamp'),
      c.req.header('X-Report-Signature'),
      body,
      Date.now(),
    );
    if (!ok) throw new ForbiddenError('Invalid signature');
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new ValidationError('Invalid JSON');
    }
    await c.get('container').backups.record(parseOrThrow(backupReportSchema, json));
    return c.body(null, 204);
  },
);
