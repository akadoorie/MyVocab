import { fromBase64Url, toBase64Url } from '../lib/cursor';

/**
 * The practice token (PRD §14.3, D-133): a signed list of the cards a practice served to a learner.
 * Know marks and saves are accepted only for cards in a valid token of that learner, so nobody can
 * mark arbitrary terms to read their card backs, and no served-card record is written to D1.
 */

export const PRACTICE_TOKEN_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

type Payload = { u: string; c: string[]; e: number };

const cardKey = (termId: string, langTarget: string) => `${termId}:${langTarget}`;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export async function signPracticeToken(
  secret: string,
  userId: string,
  cards: readonly { termId: string; langTarget: string }[],
  now: number,
): Promise<string> {
  const payload: Payload = {
    u: userId,
    c: cards.map((c) => cardKey(c.termId, c.langTarget)),
    e: now + PRACTICE_TOKEN_DAYS * DAY,
  };
  const body = toBase64Url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(
    'HMAC',
    await hmacKey(secret),
    new TextEncoder().encode(body),
  );
  return `${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

/**
 * The cards a token lists, or null when it is forged, altered, expired or another user's. The
 * signature is checked with `crypto.subtle.verify` (constant time).
 */
export async function verifyPracticeToken(
  secret: string,
  token: string,
  userId: string,
  now: number,
): Promise<{ has(termId: string, langTarget: string): boolean } | null> {
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  let ok: boolean;
  try {
    ok = await crypto.subtle.verify(
      'HMAC',
      await hmacKey(secret),
      base64UrlToBytes(sig),
      new TextEncoder().encode(body),
    );
  } catch {
    return null;
  }
  if (!ok) return null;
  let payload: Payload;
  try {
    payload = JSON.parse(fromBase64Url(body)) as Payload;
  } catch {
    return null;
  }
  if (payload.u !== userId || typeof payload.e !== 'number' || payload.e < now) return null;
  const cards = new Set(Array.isArray(payload.c) ? payload.c : []);
  return { has: (termId, langTarget) => cards.has(cardKey(termId, langTarget)) };
}
