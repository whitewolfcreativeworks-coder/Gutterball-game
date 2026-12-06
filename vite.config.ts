import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// base './' so the build works from GitHub Pages sub-paths or any static host.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  build: { target: 'es2020', chunkSizeWarningLimit: 1500 },
  // (v24: every world builds its colony too, so a test that builds all twelve courses takes a while)
  test: { include: ['tests/**/*.test.ts'], testTimeout: 120000 },
} as any);
