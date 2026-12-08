import { Hono } from 'hono';
import {
  socialSignInRequestSchema,
  type HealthResponse,
  type SessionUser,
  type VersionResponse,
} from '@myvocab/contracts';
import { ALLOWED_AUTH_ROUTES, createAuth, toSessionUser, type Auth } from './auth/auth';
import { withNeutralSignInRedirect } from './auth/sign-in-error';
import { internalRoutes } from './routes/internal';
import { matchedRoutes } from 'hono/route';
import { recordEvent, recordRequest, type Audience } from './lib/app-events';
import { loadConfig, type AppConfig } from './config';
import { createContainer, type Container } from './container';
import { parseOrThrow, readJson } from './lib/validate';
import { apiHeaders } from './middleware/api-headers';
import { burstLimit, ipKey } from './middleware/burst-limit';
import { errorHandler, NotFoundError, notFoundHandler } from './middleware/errors';
import { mutationGuard } from './middleware/mutation-guard';
import { adminRoutes } from './routes/admin';
import { meRoutes } from './routes/me';
import { publicRoutes } from './routes/public';
import { testRoutes } from './routes/test-only';
import { hashIp } from './services/usage-limit-service';
import type { Actor } from './repositories/interfaces';
import type { Requester } from './services/practice-service';
import { APP_VERSION } from './version';

export type AppEnv = {
  Bindings: Env;
  Variables: {
    config: AppConfig;
    container: Container;
    /** Better Auth for this request, created on first use (PRD §13.1). */
    auth: () => Auth;
    /**
     * The signed-in user (null for guests and banned users), resolved once per request. May come
     * from the 5-minute cookie cache (§11.2).
     */
    currentUser: () => Promise<SessionUser | null>;
    /** The same, always checked against the database (admin routes, account deletion; §14.4). */
    currentUserFresh: () => Promise<SessionUser | null>;
    /** Who is calling: resolved lazily (and once) per request. */
    requester: () => Promise<Requester>;
    /**
     * Guest or registered, for the Usage page's split (D-215); null for admin screens and system
     * calls. No lookup of its own: the session's answer when this request already resolved it,
     * otherwise whether the sign-in cookie is present.
     */
    audience: () => Audience | null;
    /** The admin making the request (set by requireAdmin, used for audit entries). */
    actor: Actor;
    /** The burst limit that refused this request, if one did (D-218). */
    burstRule?: string;
  };
};

function once<T>(fn: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = fn();
      done = true;
    }
    return value;
  };
}

/** Better Auth's session cookie (plain on http://localhost, `__Secure-` prefixed on https). */
const SESSION_COOKIE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;
/** Calls that are neither a guest's nor a learner's (D-215): admin screens, backup reports, tests. */
const NOT_LEARNER_PATH = /^\/api\/(?:admin|internal|test)(?:\/|$)/;

/** Builds the Hono app for /api/* (PRD §12). Static assets are served by Workers Assets. */
/**
 * "GET /api/terms/:id": the method and the pattern of the route that answered (never the real path,
 * which can hold ids). Middleware is registered for every method ("ALL"); a request only middleware
 * matched (a 404 for an unknown path) is "other". Exported for tests.
 */
export function routeOf(
  method: string,
  routes: readonly { method: string; path: string }[],
): string {
  const handler = routes.findLast((r) => r.method !== 'ALL');
  return handler ? `${method} ${handler.path}` : 'other';
}

export function createApp() {
  const app = new Hono<AppEnv>().basePath('/api');

  app.use('*', apiHeaders);
  app.get('/health', (c) => c.json<HealthResponse>({ ok: true, version: APP_VERSION }));
  // The deployed version (D-163) and when it was deployed (D-221), for the logo and the admin top
  // bar; no database.
  app.get('/version', (c) =>
    c.json<VersionResponse>({
      // Typed as "" (its value in wrangler.jsonc); the deploy sets the real one.
      version: (c.env.APP_VERSION as string) || null,
      deployedAt: c.env.CF_VERSION_METADATA?.timestamp || null,
    }),
  );

  app.use('*', async (c, next) => {
    const config = loadConfig(c.env);
    const container = createContainer(c.env.DB, config);
    c.set('config', config);
    c.set('container', container);
    c.set(
      'auth',
      once(() => createAuth(config, container.db)),
    );

    // A rolling session refresh (at most daily) comes back as a Set-Cookie: pass it on.
    const refreshedCookies: string[] = [];
    const hasSessionCookie = SESSION_COOKIE.test(c.req.header('Cookie') ?? '');
    /** The session's answer, once this request has asked for it. */
    let resolved: Audience | null = null;
    const session = (fresh: boolean) =>
      once(async () => {
        const user = await lookUp(fresh);
        resolved = user ? 'registered' : 'guest';
        return user;
      });
    const lookUp = async (fresh: boolean) => {
      // Guests have no session cookie: don't even build Better Auth for them.
      if (!hasSessionCookie) return null;
      const { headers, response } = await c
        .get('auth')()
        .api.getSession({
          headers: c.req.raw.headers,
          returnHeaders: true,
          ...(fresh ? { query: { disableCookieCache: true } } : {}),
        });
      refreshedCookies.push(...headers.getSetCookie());
      return response ? toSessionUser(response.user, config.ownerEmails) : null;
    };
    c.set('currentUser', session(false));
    c.set('currentUserFresh', session(true));
    c.set(
      'requester',
      once(async (): Promise<Requester> => {
        const user = await c.get('currentUser')();
        if (user) return { kind: 'learner', userId: user.id, isAdmin: user.role === 'admin' };
        const ip = c.req.header('CF-Connecting-IP') ?? null;
        return {
          kind: 'guest',
          ip,
          ipHash: await hashIp(ip ?? 'unknown', config.USAGE_HASH_SECRET),
        };
      }),
    );
    const audience = (): Audience | null =>
      NOT_LEARNER_PATH.test(c.req.path)
        ? null
        : (resolved ?? (hasSessionCookie ? 'registered' : 'guest'));
    c.set('audience', audience);
    const started = Date.now();
    await next();
    for (const cookie of refreshedCookies) c.res.headers.append('Set-Cookie', cookie);
    // One data point per call, without a D1 write (D-215, D-218): who, the route pattern, the time
    // and a burst refusal. /health and /version answer before this and aren't counted.
    recordRequest(c.env.EVENTS, {
      audience: audience() ?? 'other',
      route: routeOf(c.req.method, matchedRoutes(c)),
      durationMs: Date.now() - started,
      rule: c.get('burstRule') ?? null,
    });
  });
  app.use('*', mutationGuard);

  // Better Auth: only the endpoints this app uses; the body of sign-in is checked strictly.
  app.on(['GET', 'POST'], '/auth/*', burstLimit('RL_AUTH', ipKey), async (c) => {
    if (!ALLOWED_AUTH_ROUTES.has(`${c.req.method} ${c.req.path}`)) throw new NotFoundError();
    if (c.req.path === '/api/auth/sign-in/social') {
      parseOrThrow(socialSignInRequestSchema, await readJson(c.req.raw.clone()));
    }
    // A failed sign-in comes back to a neutral address that never says why (PRD FR-L56).
    const res = await c.get('auth')().handler(c.req.raw);
    const out = withNeutralSignInRedirect(res, new URL(c.get('config').APP_URL).origin);
    // A failed or refused Google sign-in: counted for the Learners page, no D1 write (D-193).
    const signin = new URL(
      out.headers.get('Location') ?? '/',
      'https://x.invalid',
    ).searchParams.get('signin');
    if (signin === 'error') recordEvent(c.env.EVENTS, 'signin_error');
    if (signin === 'refused') recordEvent(c.env.EVENTS, 'signin_refused');
    return out;
  });

  app.route('/', publicRoutes);
  app.route('/', meRoutes);
  app.route('/admin', adminRoutes);
  app.route('/internal', internalRoutes);
  app.route('/test', testRoutes);

  app.notFound(notFoundHandler);
  app.onError(errorHandler);
  return app;
}
