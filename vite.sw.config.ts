// A shared chunk would need an `import`, which a classic service worker cannot do.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { browserTargets } from './vite.config.ts';

const root = resolve(import.meta.dirname, 'client');
const outDir = resolve(import.meta.dirname, 'dist', 'client');
const assets = readdirSync(resolve(outDir, 'assets')).filter((name) => !/\.(br|gz)$/.test(name));
const files = ['/', ...assets.map((name) => `/assets/${name}`)];
const hash = createHash('sha256').update(readFileSync(resolve(outDir, 'index.html'))).update(files.join());

export default defineConfig({
  root,
  publicDir: false,
  define: { SHELL: JSON.stringify({ name: `shell-${hash.digest('hex').slice(0, 12)}`, files }) },
  build: {
    outDir,
    emptyOutDir: false,
    copyPublicDir: false,
    target: browserTargets,
    lib: {
      entry: resolve(root, 'src', 'sw.ts'),
      formats: ['iife'],
      name: 'WebChatServiceWorker',
      fileName: () => 'sw.js',
    },
  },
});
