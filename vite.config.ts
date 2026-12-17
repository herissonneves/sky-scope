import { readFileSync } from 'node:fs';

import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';

import { POST as clientErrorHandler } from './api/client-error.ts';
import { POST as cspReportHandler } from './api/csp-report.ts';
import { GET as openWeatherProxy } from './api/openweather.ts';

type Handler = (request: Request) => Promise<Response>;

/** Routes served from the Vercel Functions in `api/` locally, so no Vercel CLI is needed. */
const DEV_FUNCTIONS: Record<string, Handler> = {
  '/api/openweather': openWeatherProxy,
  '/api/client-error': clientErrorHandler,
  '/api/csp-report': cspReportHandler,
};

function mountFunctions(server: ViteDevServer | PreviewServer): void {
  for (const [route, handler] of Object.entries(DEV_FUNCTIONS)) {
    server.middlewares.use(route, async (req, res) => {
      try {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (typeof value === 'string') headers.set(name, value);
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const response = await handler(
          new Request(`http://localhost${req.originalUrl}`, {
            method: req.method,
            headers,
            body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
          }),
        );
        res.statusCode = response.status;
        response.headers.forEach((value, name) => res.setHeader(name, value));
        res.end(await response.text());
      } catch (error) {
        server.config.logger.error(`[vercel-functions] ${String(error)}`);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ message: 'Dev server error' }));
      }
    });
  }
}

/** Serves the functions in `api/` for `pnpm dev` and `pnpm preview` (used by the E2E tests). */
function vercelFunctions(): Plugin {
  return {
    name: 'vercel-functions',
    configureServer: mountFunctions,
    configurePreviewServer: mountFunctions,
  };
}

/**
 * The headers `vercel.json` sends in production, for `pnpm preview`, so the E2E tests run the
 * build under the real CSP. HSTS and `upgrade-insecure-requests` are left out: preview is plain
 * HTTP on localhost.
 */
function productionHeaders(): Record<string, string> {
  const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
  const rule = config.headers.find((r) => r.source === '/(.*)');
  const headers = Object.fromEntries((rule?.headers ?? []).map((h) => [h.key, h.value]));
  delete headers['Strict-Transport-Security'];
  headers['Content-Security-Policy'] = (headers['Content-Security-Policy'] ?? '')
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d !== 'upgrade-insecure-requests')
    .join('; ');
  return headers;
}

export default defineConfig(({ mode }) => {
  // Make the server-only key from `.env` visible to the dev proxy (never exposed to the client).
  const { OPEN_WEATHER_API_KEY } = loadEnv(mode, process.cwd(), '');
  if (OPEN_WEATHER_API_KEY) process.env.OPEN_WEATHER_API_KEY = OPEN_WEATHER_API_KEY;

  return {
    plugins: [react(), vercelFunctions()],
    define: {
      // Short commit of the deploy (Vercel sets VERCEL_GIT_COMMIT_SHA at build time), sent with
      // error reports so a stack trace can be matched to its build.
      'import.meta.env.VITE_RELEASE': JSON.stringify(
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || 'dev',
      ),
    },
    build: {
      // Maps are written next to the bundle (to decode reported stacks) but not linked from it.
      sourcemap: 'hidden',
    },
    server: {
      port: 5173,
    },
    preview: {
      port: 4173,
      headers: productionHeaders(),
    },
  };
});
