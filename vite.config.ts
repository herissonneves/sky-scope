import path from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

import { GET as openWeatherProxy } from './api/openweather';

/** Serves the Vercel Function `api/openweather.ts` during `pnpm dev`, so no Vercel CLI is needed. */
function openWeatherDevProxy(): Plugin {
  return {
    name: 'openweather-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/api/openweather', async (req, res) => {
        try {
          const headers = new Headers();
          for (const [name, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(name, value);
          }
          const response = await openWeatherProxy(
            new Request(`http://localhost${req.originalUrl}`, { headers }),
          );
          res.statusCode = response.status;
          response.headers.forEach((value, name) => res.setHeader(name, value));
          res.end(await response.text());
        } catch (error) {
          server.config.logger.error(`[openweather-dev-proxy] ${String(error)}`);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ message: 'Dev proxy error' }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Make the server-only key from `.env` visible to the dev proxy (never exposed to the client).
  const { OPEN_WEATHER_API_KEY } = loadEnv(mode, process.cwd(), '');
  if (OPEN_WEATHER_API_KEY) process.env.OPEN_WEATHER_API_KEY = OPEN_WEATHER_API_KEY;

  return {
    plugins: [react(), openWeatherDevProxy()],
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
