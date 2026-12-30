import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { serviceWorker } from './scripts/sw-plugin.js';

export default defineConfig({
  plugins: [react(), serviceWorker({ template: 'src/sw.js' })],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:3068' } },
  build: { outDir: 'dist', emptyOutDir: true },
  test: { environment: 'node', testTimeout: 20_000, hookTimeout: 30_000, include: ['tests/**/*.test.{js,jsx,ts}'] },
});
