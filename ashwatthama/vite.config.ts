import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The live site's security headers, applied to the local preview too, so the browser tests catch a
// policy that would block the face reader before it is deployed.
const { headers } = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as {
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const everywhere = headers.find((h) => h.source === '/(.*)')!.headers;

export default defineConfig({
  // Relative paths let the same build run from a domain root or any sub-folder.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
  preview: { headers: Object.fromEntries(everywhere.map((h) => [h.key, h.value])) },
});
