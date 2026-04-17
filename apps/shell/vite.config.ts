import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In dev, the Vite dev server proxies /api calls to the Rust runtime.
    // In production, the runtime serves the built assets directly and no
    // proxy is needed.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:51820',
        changeOrigin: false,
      },
    },
  },
  build: {
    // The runtime serves the frontend from `<repo root>/web`, so we emit
    // straight into that directory.
    outDir: resolve(here, '../../web'),
    emptyOutDir: true,
  },
});
