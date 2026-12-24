import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths let the same build run from a domain root or any sub-folder.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
});
