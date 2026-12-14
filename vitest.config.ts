import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Fixed time zone, so messages with local times (e.g. the daily reset at 21:00 in Brasília) are
// the same on every machine. Test workers inherit it.
process.env.TZ = 'America/Sao_Paulo';

export default defineConfig({
  plugins: [react()],
  test: {
    // Browser code (sessionStorage, navigator, React) runs in jsdom; the serverless proxy tests
    // opt into the Node environment with a `@vitest-environment node` docblock.
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'api/**/*.ts'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
      reporter: ['text', 'html'],
      // The suite is at 100%; CI fails if coverage drops below these floors.
      thresholds: {
        statements: 95,
        branches: 95,
        functions: 95,
        lines: 95,
      },
    },
  },
});
