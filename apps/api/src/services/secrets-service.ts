import {
  SECRETS,
  tokenExpirySchema,
  type AdminSecrets,
  type SecretId,
  type SecretStatus,
  type SecretView,
  type TokenExpiry,
} from '@myvocab/contracts';
import type { BackupRunRepository } from '../repositories/interfaces';

const DAY = 24 * 60 * 60 * 1000;
/** Yellow this long before a token expires; red from EXPIRY_DANGER_DAYS (and once it has). */
export const EXPIRY_WARN_DAYS = 30;
export const EXPIRY_DANGER_DAYS = 7;
/** Enough of the newest backup runs to find each kind's last report. */
const RUNS_READ = 30;

/** A token's state from its expiry: unknown while it isn't known; red when inactive or close. */
export function expiryStatus(expires: TokenExpiry | null, now: number): SecretStatus {
  if (expires === null) return 'unknown';
  if (expires === 'never') return 'ok';
  if (expires === 'inactive') return 'danger';
  const left = Date.parse(expires) - now;
  if (left <= EXPIRY_DANGER_DAYS * DAY) return 'danger';
  if (left <= EXPIRY_WARN_DAYS * DAY) return 'warn';
  return 'ok';
}

/** The page's status: the worst of the secrets; unknown isn't an alarm. */
export function secretsStatus(views: readonly SecretView[]): AdminSecrets['status'] {
  if (views.some((v) => v.status === 'danger')) return 'danger';
  if (views.some((v) => v.status === 'warn')) return 'warn';
  return 'ok';
}

/** A value the deploy or a report handed over, as an expiry; anything else is unknown. */
export function parseExpiry(value: unknown): TokenExpiry | null {
  const parsed = tokenExpirySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Secrets (D-223): for each token, secret and key, whether the Worker has it and, for tokens, when
 * it expires. Values are never read back: only whether each Worker variable is non-empty.
 * - the analytics token: checked live with Cloudflare's free "verify token" call;
 * - the deploy token: checked by the Deploy workflow and handed over as DEPLOY_TOKEN_EXPIRES;
 * - the two backup tokens: checked by the backup jobs and sent with each report.
 */
export class SecretsService {
  constructor(
    private readonly deps: {
      /** Whether each Worker variable is set (non-empty), by name. */
      workerHas: (variable: string) => boolean;
      /** Checks the analytics token; null when it or the account id isn't set. */
      checkAnalytics: (() => Promise<TokenExpiry>) | null;
      /** DEPLOY_TOKEN_EXPIRES as the last deploy set it, and when that deploy was. */
      deploy: { expires: string; at: number | null };
      runs: BackupRunRepository;
      /** This repository on GitHub ("owner/name"), as the deploy set it; null locally. */
      appRepo: string | null;
      now?: () => number;
    },
  ) {}

  async report(): Promise<AdminSecrets> {
    const now = (this.deps.now ?? Date.now)();
    const [analytics, runs] = await Promise.all([
      this.analytics(now),
      this.deps.runs.latest(RUNS_READ),
    ]);
    // Each backup kind's newest report that carries its token's expiry.
    const reported = (kind: 'content' | 'full') => {
      const run = runs.find((r) => r.kind === kind && r.tokenExpires !== undefined);
      return { expires: run ? parseExpiry(run.tokenExpires) : null, at: run?.at ?? null };
    };
    const tokens: Partial<Record<SecretId, { expires: TokenExpiry | null; at: number | null }>> = {
      analyticsToken: analytics,
      deployToken: { expires: parseExpiry(this.deps.deploy.expires), at: this.deps.deploy.at },
      backupReadToken: reported('content'),
      backupExportToken: reported('full'),
    };
    const secrets = SECRETS.map((meta): SecretView => {
      const inWorker = meta.place === 'worker' || meta.place === 'workerAndContent';
      const set = inWorker ? this.deps.workerHas(meta.variable) : null;
      const token = tokens[meta.id];
      if (set === false) {
        return token
          ? { id: meta.id, set, expires: null, checkedAt: null, status: 'danger' }
          : { id: meta.id, set, status: 'danger' };
      }
      if (!token) return { id: meta.id, set, status: 'ok' };
      return {
        id: meta.id,
        set,
        expires: token.expires,
        checkedAt: token.expires === null ? null : token.at,
        status: expiryStatus(token.expires, now),
      };
    });
    const contentRepo = runs.find((r) => r.repo)?.repo ?? null;
    return {
      status: secretsStatus(secrets),
      secrets,
      repos: { app: this.deps.appRepo, content: contentRepo },
    };
  }

  private async analytics(now: number) {
    const check = this.deps.checkAnalytics;
    if (!check) return { expires: null, at: null };
    try {
      return { expires: await check(), at: now };
    } catch (error) {
      console.error(
        JSON.stringify({
          level: 'error',
          msg: 'token check failed',
          name: (error as Error).name,
          message: (error as Error).message,
        }),
      );
      return { expires: null, at: null };
    }
  }
}
