/** Opaque page cursors: JSON in URL-safe base64 (any Unicode, e.g. Hebrew sort keys). */

export function toBase64Url(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(value: string): string {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)));
}

export function encodeCursor(value: unknown): string {
  return toBase64Url(JSON.stringify(value));
}

/** Decodes a cursor; null when it isn't valid JSON in base64. */
export function decodeCursor(raw: string): unknown {
  try {
    return JSON.parse(fromBase64Url(raw)) as unknown;
  } catch {
    return null;
  }
}
