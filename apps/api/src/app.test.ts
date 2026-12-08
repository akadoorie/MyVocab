import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  errorResponseSchema,
  healthResponseSchema,
  versionResponseSchema,
} from '@myvocab/contracts';

const BASE = 'https://myvocab.test';

describe('GET /api/health', () => {
  it('returns ok and the app version', async () => {
    const res = await exports.default.fetch(`${BASE}/api/health`);
    expect(res.status).toBe(200);
    const body = healthResponseSchema.parse(await res.json());
    expect(body.ok).toBe(true);
  });

  it('marks every /api response as noindex and no-store', async () => {
    const res = await exports.default.fetch(`${BASE}/api/health`);
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('GET /api/version (D-163)', () => {
  it('returns the deployed version, null where the deploy did not set it, never cached', async () => {
    const res = await exports.default.fetch(`${BASE}/api/version`);
    expect(res.status).toBe(200);
    const body = versionResponseSchema.parse(await res.json());
    expect(body.version).toBeNull();
    // When it was deployed (D-221): Cloudflare's version metadata, a date or null.
    expect(body.deployedAt === null || !Number.isNaN(Date.parse(body.deployedAt))).toBe(true);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});

describe('unknown /api routes', () => {
  it('return a JSON 404 in the shared error shape', async () => {
    const res = await exports.default.fetch(`${BASE}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(errorResponseSchema.parse(await res.json()).error.code).toBe('NOT_FOUND');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
