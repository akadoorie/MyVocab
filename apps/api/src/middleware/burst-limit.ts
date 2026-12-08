import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../app';
import type { BurstRule } from '@myvocab/contracts';
import type { LIMITER_NAMES } from '../config';
import { RateLimitedError } from './errors';

type LimiterName = (typeof LIMITER_NAMES)[number];

/** The rule's short name on the Usage page (D-218). */
export const BURST_RULE: Record<LimiterName, BurstRule> = {
  RL_PRACTICES: 'practices',
  RL_COUNTS: 'counts',
  RL_AUTH: 'auth',
  RL_IMPORT: 'import',
  RL_ADMIN: 'admin',
  RL_ME: 'me',
};

/** Per-IP key: the hashed IP (the same HMAC as the usage counters), never the raw address. */
export async function ipKey(c: Context<AppEnv>): Promise<string> {
  const requester = await c.get('requester')();
  if (requester.kind === 'guest') return `ip:${requester.ipHash}`;
  // Signed-in requests are keyed by account (an IP can be shared by many learners).
  return `user:${requester.userId}`;
}

/** Per-admin key (used after requireAdmin). */
export function adminKey(c: Context<AppEnv>): string {
  return `admin:${c.get('actor')?.userId ?? 'unknown'}`;
}

/**
 * Burst limits (PRD §14.3) with the Workers Rate Limiting binding: per minute, in memory at the
 * edge, no D1 writes. Over the limit → 429 before any other work.
 */
export function burstLimit(
  name: LimiterName,
  key: (c: Context<AppEnv>) => string | Promise<string>,
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    // Missing only in development or tests: production refuses to start without them (config.ts).
    const limiter = c.env[name] as RateLimit | undefined;
    if (limiter) {
      const { success } = await limiter.limit({ key: await key(c) });
      if (!success) {
        // Counted with the request's data point (D-218): which rule refused it.
        c.set('burstRule', BURST_RULE[name]);
        throw new RateLimitedError('Too many requests. Please slow down and try again.');
      }
    }
    await next();
  });
}
