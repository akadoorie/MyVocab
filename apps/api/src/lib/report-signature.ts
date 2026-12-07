/**
 * Signed reports from the backup workflow (PRD §7.12): HMAC-SHA256 over "<timestamp>.<body>" with
 * the shared BACKUP_REPORT_SECRET, sent as `X-Report-Timestamp` (ms) and `X-Report-Signature`
 * (hex). A report older or newer than 5 minutes is refused, so a captured one can't be replayed later.
 */
export const REPORT_MAX_SKEW_MS = 5 * 60_000;

async function key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/** The hex signature (the workflow computes the same with openssl). */
export async function signReport(secret: string, timestamp: string, body: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    'HMAC',
    await key(secret),
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True only for a fresh timestamp and a matching signature (compared in constant time). */
export async function verifyReport(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: string,
  now: number,
): Promise<boolean> {
  if (!secret || !timestamp || !signature || !/^\d{1,16}$/.test(timestamp)) return false;
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(now - Number(timestamp)) > REPORT_MAX_SKEW_MS) return false;
  const bytes = new Uint8Array(signature.match(/../g)!.map((h) => parseInt(h, 16)));
  return crypto.subtle.verify(
    'HMAC',
    await key(secret),
    bytes,
    new TextEncoder().encode(`${timestamp}.${body}`),
  );
}
