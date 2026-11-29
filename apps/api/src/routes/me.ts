import {
  deleteMeRequestSchema,
  langTargetQuerySchema,
  practiceProgressRequestSchema,
  restoreKnownRequestSchema,
  termListQuerySchema,
  termParamSchema,
  type MeResponse,
  type SessionUser,
} from '@myvocab/contracts';
import { Hono, type Context } from 'hono';
import { deleteCookie } from 'hono/cookie';
import type { AppEnv } from '../app';
import { parseOrThrow, readJson } from '../lib/validate';
import { burstLimit, ipKey } from '../middleware/burst-limit';
import { UnauthorizedError } from '../middleware/errors';

/** The signed-in user; 401 for guests (PRD §12.3). */
async function requireUser(c: Context<AppEnv>): Promise<SessionUser> {
  const user = await c.get('currentUser')();
  if (!user) throw new UnauthorizedError();
  return user;
}

/** Clears Better Auth's session cookies on this response (after the account is gone). */
async function clearAuthCookies(c: Context<AppEnv>): Promise<void> {
  const ctx = await c.get('auth')().$context;
  for (const cookie of [
    ctx.authCookies.sessionToken,
    ctx.authCookies.dontRememberToken,
    ctx.authCookies.sessionData,
  ]) {
    deleteCookie(c, cookie.name, {
      path: cookie.attributes.path ?? '/',
      secure: cookie.attributes.secure ?? false,
      httpOnly: true,
      sameSite: 'Lax',
    });
  }
}

/**
 * Current user, known terms, saved cards and practice progress (PRD §12.2–12.3). `user_id` always
 * comes from the session.
 */
export const meRoutes = new Hono<AppEnv>()
  // Every change to a learner's own data is rate limited per account: each one writes to D1, whose
  // daily write allowance the whole site shares (PRD §11.2, §14.3).
  .on(['POST', 'PUT', 'PATCH', 'DELETE'], '/me/*', burstLimit('RL_ME', ipKey))
  .on('DELETE', '/me', burstLimit('RL_ME', ipKey))
  .get('/me', async (c) => c.json<MeResponse>({ user: await c.get('currentUser')() }))

  .delete('/me', async (c) => {
    // Always checked against the database, never the cookie cache (§14.4).
    const user = await c.get('currentUserFresh')();
    if (!user) throw new UnauthorizedError();
    parseOrThrow(deleteMeRequestSchema, await readJson(c.req));
    await c.get('container').accounts.deleteAccount(user.id);
    await clearAuthCookies(c);
    return c.json({ ok: true as const });
  })

  /** A practice's known marks and saves, in one request (D-137). */
  .post('/me/practice-progress', async (c) => {
    const user = await requireUser(c);
    const body = parseOrThrow(practiceProgressRequestSchema, await readJson(c.req));
    return c.json(await c.get('container').learner.progress(user.id, body));
  })

  .get('/me/known', async (c) => {
    const user = await requireUser(c);
    const q = parseOrThrow(termListQuerySchema, c.req.query());
    return c.json(await c.get('container').learner.listKnown(user.id, q));
  })

  .post('/me/known/restore', async (c) => {
    const user = await requireUser(c);
    const body = parseOrThrow(restoreKnownRequestSchema, await readJson(c.req));
    const restored = await c.get('container').learner.restoreKnown(user.id, body);
    return c.json({ restored });
  })

  .delete('/me/known/:termId', async (c) => {
    const user = await requireUser(c);
    const { termId } = parseOrThrow(termParamSchema, c.req.param());
    const { langTarget } = parseOrThrow(langTargetQuerySchema, c.req.query());
    const removed = await c.get('container').learner.removeKnown(user.id, termId, langTarget);
    return c.json({ removed });
  })

  .get('/me/saved', async (c) => {
    const user = await requireUser(c);
    const q = parseOrThrow(termListQuerySchema, c.req.query());
    return c.json(await c.get('container').learner.listSaved(user.id, q));
  })

  .delete('/me/saved/:termId', async (c) => {
    const user = await requireUser(c);
    const { termId } = parseOrThrow(termParamSchema, c.req.param());
    const { langTarget } = parseOrThrow(langTargetQuerySchema, c.req.query());
    await c.get('container').learner.removeSaved(user.id, termId, langTarget);
    return c.json({ saved: false as const });
  });
