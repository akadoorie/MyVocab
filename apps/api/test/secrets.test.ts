import { env } from 'cloudflare:test';
import {
  adminSecretsSchema,
  backupReportSchema,
  SECRETS,
  type SecretView,
} from '@myvocab/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/db/client';
import { checkToken, TokenCheckError } from '../src/lib/cloudflare-token';
import { D1BackupRunRepository } from '../src/repositories/d1/backups';
import { expiryStatus, parseExpiry, SecretsService } from '../src/services/secrets-service';
import { authed, signIn } from './helpers';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 12, 0);

/** A fake Cloudflare: answers per endpoint ("user" or "account"). */
function cloudflare(answers: Partial<Record<'user' | 'account', [number, unknown] | Error>>) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
    const answer = answers[url.includes('/user/') ? 'user' : 'account'] ?? [404, {}];
    if (answer instanceof Error) throw answer;
    return Response.json(answer[1], { status: answer[0] });
  };
  return { calls, fetcher };
}

const active = (expires_on?: string) => ({
  success: true,
  result: { id: 'x', status: 'active', ...(expires_on ? { expires_on } : {}) },
});

describe("a Cloudflare token's expiry (D-223)", () => {
  it('a token of My Profile: its end date, or never; the token goes in the header only', async () => {
    const dated = cloudflare({ user: [200, active('2027-12-01T00:00:00Z')] });
    expect(await checkToken('tok', 'acct', dated.fetcher)).toBe('2027-12-01T00:00:00Z');
    expect(dated.calls).toEqual([
      { url: 'https://api.cloudflare.com/client/v4/user/tokens/verify', auth: 'Bearer tok' },
    ]);
    const open = cloudflare({ user: [200, active()] });
    expect(await checkToken('tok', 'acct', open.fetcher)).toBe('never');
  });

  it("an account's token: the account endpoint, after the user one refuses it", async () => {
    const { calls, fetcher } = cloudflare({
      user: [401, { success: false }],
      account: [200, active('2027-06-30T10:00:00.000Z')],
    });
    expect(await checkToken('tok', 'acct', fetcher)).toBe('2027-06-30T10:00:00Z');
    expect(calls[1]?.url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/tokens/verify');
  });

  it('expired, disabled or refused everywhere: inactive', async () => {
    const disabled = cloudflare({
      user: [200, { success: true, result: { status: 'disabled' } }],
    });
    expect(await checkToken('tok', 'acct', disabled.fetcher)).toBe('inactive');
    const refused = cloudflare({ user: [401, {}], account: [401, {}] });
    expect(await checkToken('tok', 'acct', refused.fetcher)).toBe('inactive');
  });

  it("an error that isn't an answer is thrown, without the token", async () => {
    const down = cloudflare({ user: new TypeError('network tok') });
    const error = await checkToken('tok', 'acct', down.fetcher).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TokenCheckError);
    expect((error as Error).message).toBe('request failed: TypeError');
    const broken = cloudflare({ user: [500, {}] });
    await expect(checkToken('tok', undefined, broken.fetcher)).rejects.toThrow('HTTP 500');
  });
});

describe('the state of a token from its expiry', () => {
  it('ok, yellow from 30 days, red from 7 and once inactive; unknown while not known', () => {
    const at = (days: number) => new Date(NOW + days * DAY).toISOString();
    expect(expiryStatus(at(31), NOW)).toBe('ok');
    expect(expiryStatus(at(30), NOW)).toBe('warn');
    expect(expiryStatus(at(8), NOW)).toBe('warn');
    expect(expiryStatus(at(7), NOW)).toBe('danger');
    expect(expiryStatus(at(-1), NOW)).toBe('danger');
    expect(expiryStatus('never', NOW)).toBe('ok');
    expect(expiryStatus('inactive', NOW)).toBe('danger');
    expect(expiryStatus(null, NOW)).toBe('unknown');
  });

  it("what the deploy hands over: a date, never or inactive; anything else isn't known", () => {
    expect(parseExpiry('2027-12-01T00:00:00Z')).toBe('2027-12-01T00:00:00Z');
    expect(parseExpiry('never')).toBe('never');
    expect(parseExpiry('unknown')).toBeNull();
    expect(parseExpiry('')).toBeNull();
    expect(parseExpiry('2027-12-01; rm')).toBeNull();
  });
});

describe('the secrets service', () => {
  const runs = () => new D1BackupRunRepository(createDb(env.DB), env.DB);
  const service = (over: Partial<ConstructorParameters<typeof SecretsService>[0]> = {}) =>
    new SecretsService({
      workerHas: () => true,
      checkAnalytics: async () => '2027-12-01T00:00:00Z',
      deploy: { expires: '2026-12-20T00:00:00Z', at: NOW - DAY },
      runs: runs(),
      appRepo: 'someone/app',
      now: () => NOW,
      ...over,
    });
  const byId = (list: SecretView[]) => Object.fromEntries(list.map((s) => [s.id, s]));

  it('every secret, in order; tokens with their expiry and when it was read', async () => {
    await runs().add(
      { kind: 'content', status: 'ok', repo: 'someone/content', runId: '1', tokenExpires: 'never' },
      NOW - 2 * DAY,
    );
    const report = await service().report();
    expect(report.secrets.map((s) => s.id)).toEqual(SECRETS.map((s) => s.id));
    const s = byId(report.secrets);
    expect(s.analyticsToken).toEqual({
      id: 'analyticsToken',
      set: true,
      expires: '2027-12-01T00:00:00Z',
      checkedAt: NOW,
      status: 'ok',
    });
    // 12 days left: yellow; the page's status follows the worst.
    expect(s.deployToken).toMatchObject({ set: null, checkedAt: NOW - DAY, status: 'warn' });
    expect(s.backupReadToken).toMatchObject({ expires: 'never', checkedAt: NOW - 2 * DAY });
    // No full backup has reported yet: not known, no alarm.
    expect(s.backupExportToken).toMatchObject({
      expires: null,
      checkedAt: null,
      status: 'unknown',
    });
    expect(s.authSecret).toEqual({ id: 'authSecret', set: true, status: 'ok' });
    expect(s.backupKey).toEqual({ id: 'backupKey', set: null, status: 'ok' });
    expect(report.status).toBe('warn');
    expect(report.repos).toEqual({ app: 'someone/app', content: 'someone/content' });
  });

  it('a Worker secret that is missing is red; a failed check is unknown, and logged', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const report = await service({
      workerHas: (v) => v !== 'GOOGLE_CLIENT_SECRET',
      checkAnalytics: () => Promise.reject(new TokenCheckError('HTTP 500')),
    }).report();
    const s = byId(report.secrets);
    expect(s.googleSecret).toEqual({ id: 'googleSecret', set: false, status: 'danger' });
    expect(s.analyticsToken).toMatchObject({ expires: null, status: 'unknown' });
    expect(report.status).toBe('danger');
    expect(JSON.stringify(log.mock.calls)).toContain('HTTP 500');
    log.mockRestore();
  });

  it('without the analytics token: it is missing and nothing is asked', async () => {
    const report = await service({
      workerHas: (v) => v !== 'CF_ANALYTICS_TOKEN',
      checkAnalytics: null,
    }).report();
    expect(byId(report.secrets).analyticsToken).toMatchObject({ set: false, status: 'danger' });
  });
});

describe('the backup report carries its token’s expiry', () => {
  it('accepted with a date, never or inactive; nothing else', () => {
    const base = { kind: 'full', status: 'ok' } as const;
    expect(backupReportSchema.parse({ ...base, tokenExpires: 'inactive' })).toMatchObject({
      tokenExpires: 'inactive',
    });
    expect(() => backupReportSchema.parse({ ...base, tokenExpires: 'soon' })).toThrow();
  });
});

describe('GET /api/admin/secrets', () => {
  it("admins only; never a secret's value", async () => {
    const { cookie } = await signIn('admin');
    const res = await authed(cookie, '/admin/secrets');
    expect(res.status).toBe(200);
    const text = await res.text();
    const body = adminSecretsSchema.parse(JSON.parse(text));
    expect(body.secrets).toHaveLength(SECRETS.length);
    for (const value of [
      env.BETTER_AUTH_SECRET,
      env.PRACTICE_TOKEN_SECRET,
      env.USAGE_HASH_SECRET,
    ]) {
      if (value) expect(text).not.toContain(value);
    }
    const { cookie: user } = await signIn('user');
    expect((await authed(user, '/admin/secrets')).status).toBe(403);
  });
});
