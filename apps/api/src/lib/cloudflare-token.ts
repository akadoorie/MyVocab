import type { TokenExpiry } from '@myvocab/contracts';

/**
 * A Cloudflare API token's expiry (D-223), from Cloudflare's "verify token" call: it needs no
 * permission, reads nothing else and costs nothing. A token made under My Profile is verified at
 * /user/tokens/verify; one made under the account at /accounts/{id}/tokens/verify, tried next.
 * Errors never carry the token.
 */
const BASE = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 10_000;

export class TokenCheckError extends Error {
  override name = 'TokenCheckError';
}

type Verify = {
  success?: boolean;
  result?: { status?: string; expires_on?: string | null } | null;
};

/** Cloudflare's answer as an expiry: the date, `never`, or `inactive` (expired or disabled). */
export function expiryOf(body: Verify): TokenExpiry | null {
  if (!body.success || !body.result) return null;
  if (body.result.status !== 'active') return 'inactive';
  const at = body.result.expires_on;
  if (!at) return 'never';
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().replace('.000Z', 'Z');
}

export async function checkToken(
  token: string,
  accountId: string | undefined,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): Promise<TokenExpiry> {
  const urls = [`${BASE}/user/tokens/verify`];
  if (accountId) urls.push(`${BASE}/accounts/${encodeURIComponent(accountId)}/tokens/verify`);
  let refused = false;
  for (const url of urls) {
    let res: Response;
    try {
      res = await fetcher(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new TokenCheckError(`request failed: ${(error as Error).name}`);
    }
    const body = (await res.json().catch(() => ({}))) as Verify;
    const expiry = res.ok ? expiryOf(body) : null;
    if (expiry) return expiry;
    // 401/403: not a token of this kind (or no longer valid); the other endpoint may know it.
    if (res.status === 401 || res.status === 403 || (res.ok && !body.success)) refused = true;
    else throw new TokenCheckError(`HTTP ${res.status}`);
  }
  // Neither endpoint accepts it: expired, deleted or wrong.
  if (refused) return 'inactive';
  throw new TokenCheckError('no answer');
}
