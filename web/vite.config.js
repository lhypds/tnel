import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The tnel server (`node serve.js`, or `tnel start service`) has to be running
// separately for `pnpm dev` to show data — Vite only serves the frontend.
const API_PROXY_TARGET = process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:4100';

// Everything the dashboard is made of is served under /_tnel/, so that the
// only path tnel itself occupies on the public server is "/" — the rest is
// left for the pages being published (see the fallbacks in serve.js).
export default defineConfig({
  root: __dirname,
  base: '/_tnel/',
  plugins: [react()],
  resolve: {
    alias: {
      '@ui': path.resolve(__dirname, 'src/ui'),
      '@components': path.resolve(__dirname, 'src/components'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/_tnel/api': API_PROXY_TARGET,
    },
  },
});
