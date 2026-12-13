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
        const response = await openWeatherProxy(new Request(`http://localhost${req.originalUrl}`));
        res.statusCode = response.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(await response.text());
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
