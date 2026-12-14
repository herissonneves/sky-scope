import path from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

import { POST as clientErrorHandler } from './api/client-error';
import { GET as openWeatherProxy } from './api/openweather';

type Handler = (request: Request) => Promise<Response>;

/** Routes served from the Vercel Functions in `api/` during `pnpm dev`, so no Vercel CLI is needed. */
const DEV_FUNCTIONS: Record<string, Handler> = {
  '/api/openweather': openWeatherProxy,
  '/api/client-error': clientErrorHandler,
};

function vercelFunctionsDevServer(): Plugin {
  return {
    name: 'vercel-functions-dev-server',
    configureServer(server) {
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
                body:
                  req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
              }),
            );
            res.statusCode = response.status;
            response.headers.forEach((value, name) => res.setHeader(name, value));
            res.end(await response.text());
          } catch (error) {
            server.config.logger.error(`[vercel-functions-dev-server] ${String(error)}`);
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ message: 'Dev server error' }));
          }
        });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make the server-only key from `.env` visible to the dev proxy (never exposed to the client).
  const { OPEN_WEATHER_API_KEY } = loadEnv(mode, process.cwd(), '');
  if (OPEN_WEATHER_API_KEY) process.env.OPEN_WEATHER_API_KEY = OPEN_WEATHER_API_KEY;

  return {
    plugins: [react(), vercelFunctionsDevServer()],
    server: {
      port: 5173,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});
