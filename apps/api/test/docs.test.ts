import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DOCS_CSP } from '../src/middleware/api-headers';
import { docsPage, tryItOutMethods } from '../src/openapi/docs-page';
import { ENDPOINTS, type openApiDocument } from '../src/openapi/document';
import { api, authed, signIn } from './helpers';

describe('Swagger (PRD §12.4, safeguard 7)', () => {
  it('the page and the document are behind the admin lock', async () => {
    const learner = await signIn('user');
    const admin = await signIn('admin');
    for (const path of ['/admin/docs', '/admin/openapi.json']) {
      expect((await api(path)).status, path).toBe(401);
      expect((await authed(learner.cookie, path)).status, path).toBe(403);
      expect((await authed(admin.cookie, path)).status, path).toBe(200);
    }
  });

  it('the page loads only files from this site, under its own CSP', async () => {
    const admin = await signIn('admin');
    const res = await authed(admin.cookie, '/admin/docs');
    expect(res.headers.get('Content-Security-Policy')).toBe(DOCS_CSP);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const html = await res.text();
    expect(html).not.toMatch(/<script>|<script [^>]*>[^<]/); // no inline code
    expect(html.match(/(?:src|href)="([^"]+)"/g)?.every((a) => a.includes('="/'))).toBe(true);
    // Other API responses keep the strict CSP.
    const json = await authed(admin.cookie, '/admin/openapi.json');
    expect(json.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });

  it('"Try it out" is GET-only in production and every method locally', () => {
    expect(tryItOutMethods(true)).toBe('get');
    expect(docsPage(true)).toContain('data-methods="get"');
    expect(tryItOutMethods(false)).toBe('get,post,put,patch,delete');
  });

  it('documents every route of the app, and nothing that is not one', () => {
    const skip = /^\/api\/(auth|test)\//;
    const routes = new Set(
      createApp()
        .routes.filter((r) => r.method !== 'ALL' && !r.path.endsWith('*') && !skip.test(r.path))
        .map((r) => `${r.method.toLowerCase()} ${r.path.replace(/:(\w+)/g, '{$1}')}`),
    );
    const documented = new Set(ENDPOINTS.map((e) => `${e.method} ${e.path}`));
    expect([...routes].filter((r) => !documented.has(r))).toEqual([]);
    expect([...documented].filter((r) => !routes.has(r))).toEqual([]);
  });

  it('builds a valid-looking OpenAPI 3.1 document', async () => {
    const admin = await signIn('admin');
    const doc = await (
      await authed(admin.cookie, '/admin/openapi.json')
    ).json<ReturnType<typeof openApiDocument>>();
    expect(doc.openapi).toBe('3.1.0');
    const start = doc.paths['/api/practices']?.post as {
      requestBody: { content: Record<string, unknown> };
    };
    expect(JSON.stringify(start.requestBody)).toContain('langSource');
    const term = doc.paths['/api/admin/terms/{id}']?.get as {
      parameters: { name: string; in: string }[];
    };
    expect(term.parameters).toEqual([
      expect.objectContaining({ name: 'id', in: 'path', required: true }),
    ]);
  });
});
