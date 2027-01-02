import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** The app version shown on the home page: "1." + the commit count (D-032). Deploy checks out the
 *  full history so the count is right; without git it falls back to "1.0". */
function appVersion(): string {
  try {
    return `1.${execSync('git rev-list --count HEAD', { encoding: 'utf8' }).trim()}`;
  } catch {
    return '1.0';
  }
}

/** The production APP_URL's origin (apps/api/wrangler.jsonc), for the workers.dev redirect
 *  (src/lib/app-host.ts). Empty when it can't be read. */
function appOrigin(): string {
  try {
    const source = readFileSync(path.resolve(import.meta.dirname, '../api/wrangler.jsonc'), 'utf8');
    const json = source.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
    const url = (JSON.parse(json) as { vars?: { APP_URL?: string } }).vars?.APP_URL;
    return url ? new URL(url).origin : '';
  } catch {
    return '';
  }
}

/**
 * Swagger UI for /api/admin/docs: its two files are served from this site, never a CDN (the page's
 * CSP allows only 'self'). Its start-up script is public/swagger-ui/init.js.
 */
function swaggerUi(): Plugin {
  const dir = path.resolve(import.meta.dirname, 'node_modules/swagger-ui-dist');
  const files: Record<string, string> = {
    'swagger-ui-bundle.js': 'text/javascript',
    'swagger-ui.css': 'text/css',
  };
  return {
    name: 'myvocab-swagger-ui',
    configureServer(server) {
      server.middlewares.use('/swagger-ui', (req, res, next) => {
        const file = (req.url ?? '').split('?')[0]?.slice(1) ?? '';
        const type = files[file];
        if (!type) return next();
        res.setHeader('Content-Type', type);
        res.end(readFileSync(path.join(dir, file)));
      });
    },
    generateBundle() {
      for (const file of Object.keys(files)) {
        this.emitFile({
          type: 'asset',
          fileName: `swagger-ui/${file}`,
          source: readFileSync(path.join(dir, file)),
        });
      }
    },
  };
}

// In development, Vite serves the SPA and proxies /api to `wrangler dev` (port 8787).
// In production, the Worker serves the built dist/ folder and /api from the same origin (PRD §16).
export default defineConfig({
  plugins: [react(), tailwindcss(), swaggerUi()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(appVersion()),
    'import.meta.env.VITE_APP_ORIGIN': JSON.stringify(appOrigin()),
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:8787', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
