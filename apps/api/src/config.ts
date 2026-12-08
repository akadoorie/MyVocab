import { z } from 'zod';

/**
 * Static (deploy-time) configuration, validated with Zod at first use (PRD §10.4 "Configuration").
 * Production invariants are asserted here: the app refuses to serve if they don't hold.
 */

const TURNSTILE_TEST_SECRETS = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

/** The Workers Rate Limiting bindings (PRD §14.3); production refuses to run without any of them. */
export const LIMITER_NAMES = [
  'RL_PRACTICES',
  'RL_COUNTS',
  'RL_AUTH',
  'RL_IMPORT',
  'RL_ADMIN',
  'RL_ME',
] as const;

const envSchema = z
  .object({
    ENVIRONMENT: z.enum(['development', 'test', 'production']),
    APP_URL: z.url(),
    TURNSTILE_SITE_KEY: z.string().min(1),
    TURNSTILE_SECRET_KEY: z.string().min(1),
    USAGE_HASH_SECRET: z.string().min(16),
    /** Signs practice tokens (PRD §14.3): Know marks and saves only for served cards. */
    PRACTICE_TOKEN_SECRET: z.string().min(32),
    /** Seconds the same-for-everyone data is cached (0 = off; tests turn it off). */
    PUBLIC_CACHE_SECONDS: z.coerce.number().int().min(0).max(300).default(60),
    BETTER_AUTH_SECRET: z.string().min(32),
    GOOGLE_CLIENT_ID: z.string().default(''),
    GOOGLE_CLIENT_SECRET: z.string().default(''),
    /** Comma-separated owner emails (PRD §13.2). */
    ADMIN_EMAILS: z.string().default(''),
    CF_ACCESS_TEAM_DOMAIN: z.string().default(''),
    CF_ACCESS_AUD: z.string().default(''),
    /**
     * The Usage page (PRD §7.10): the account and a token that may only read its analytics. Optional:
     * without them only the database size is measured; the app itself is unaffected.
     */
    CF_ACCOUNT_ID: z.string().default(''),
    CF_ANALYTICS_TOKEN: z.string().default(''),
    /** The production database's id (as in wrangler.jsonc): Time Travel on the Backups page. */
    CF_D1_DATABASE_ID: z.string().default(''),
    /**
     * Backups (PRD §7.12): the secret the backup workflow signs its reports with. Optional: without
     * it reports are refused and the Backups page says it isn't set up; the app is unaffected.
     */
    BACKUP_REPORT_SECRET: z.string().default(''),
    /**
     * Set by the deploy (D-223): the deploy token's expiry as Cloudflare answered it (a date,
     * `never`, `inactive` or `unknown`), and this repository on GitHub ("owner/name"), for the
     * Secrets page. Empty elsewhere.
     */
    DEPLOY_TOKEN_EXPIRES: z.string().default(''),
    APP_REPO: z
      .string()
      .regex(/^([\w.-]{1,100}\/[\w.-]{1,100})?$/)
      .default(''),
  })
  .superRefine((env, ctx) => {
    if (env.ENVIRONMENT === 'test') {
      // Test mode enables /api/test/*: it may only ever run on this machine (PRD §12.5).
      const host = new URL(env.APP_URL).hostname;
      if (host !== 'localhost' && host !== '127.0.0.1') {
        ctx.addIssue({ code: 'custom', message: 'ENVIRONMENT=test requires a localhost APP_URL' });
      }
    }
    if (env.ENVIRONMENT !== 'production') return;
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      ctx.addIssue({ code: 'custom', message: 'Google OAuth must be configured in production' });
    }
    if (!env.CF_ACCESS_TEAM_DOMAIN || !env.CF_ACCESS_AUD) {
      ctx.addIssue({
        code: 'custom',
        message: 'Cloudflare Access must be configured in production',
      });
    }
    if (TURNSTILE_TEST_SECRETS.has(env.TURNSTILE_SECRET_KEY)) {
      ctx.addIssue({ code: 'custom', message: 'Turnstile test secret used in production' });
    }
    if (!env.APP_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', message: 'APP_URL must be https in production' });
    }
  });

export type AppConfig = z.infer<typeof envSchema> & {
  isProduction: boolean;
  /** Expected Turnstile hostname; null outside production (test keys report another host). */
  turnstileHostname: string | null;
  /** Owner emails, lower-cased (PRD §13.2). */
  ownerEmails: ReadonlySet<string>;
};

export function parseOwnerEmails(raw: string): Set<string> {
  return new Set(
    raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0),
  );
}

const cache = new WeakMap<object, AppConfig>();

export function loadConfig(env: Env): AppConfig {
  const cached = cache.get(env);
  if (cached) return cached;
  const result = envSchema.safeParse(env);
  if (!result.success) {
    // Names only: never log values (they may be secrets).
    const problems = result.error.issues.map((i) => `${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
  const isProduction = result.data.ENVIRONMENT === 'production';
  if (isProduction) {
    // A missing binding would silently switch its burst limit off.
    const missing = LIMITER_NAMES.filter(
      (name) => !(env as unknown as Record<string, unknown>)[name],
    );
    if (missing.length > 0) {
      throw new Error(`Invalid configuration: missing rate limit bindings: ${missing.join(', ')}`);
    }
  }
  const config: AppConfig = {
    ...result.data,
    isProduction,
    turnstileHostname: isProduction ? new URL(result.data.APP_URL).hostname : null,
    ownerEmails: parseOwnerEmails(result.data.ADMIN_EMAILS),
  };
  cache.set(env, config);
  return config;
}
