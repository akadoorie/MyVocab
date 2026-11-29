import { createMiddleware } from 'hono/factory';

/** The only API response that is a page: Swagger, behind both admin locks (safeguard 7). */
export const DOCS_PATH = '/api/admin/docs';
/** Its scripts and styles come only from this site; Swagger UI sets inline styles. */
export const DOCS_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * Every /api/* response: never indexed, never cached by shared caches (PRD §12, §14.2), and the
 * security headers of PRD §14.4 (pages and static files get theirs from apps/web/public/_headers).
 */
export const apiHeaders = createMiddleware(async (c, next) => {
  await next();
  c.header('X-Robots-Tag', 'noindex, nofollow');
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  const docs = c.req.path === DOCS_PATH && c.res.status === 200;
  c.header(
    'Content-Security-Policy',
    docs ? DOCS_CSP : "default-src 'none'; frame-ancestors 'none'",
  );
  c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
});
