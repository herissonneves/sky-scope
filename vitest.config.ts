import path from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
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
      include: ['src/lib/**', 'src/components/**', 'api/**'],
      reporter: ['text', 'html'],
    },
  },
});
