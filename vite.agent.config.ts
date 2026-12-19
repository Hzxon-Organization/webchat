import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false,
  build: {
    ssr: resolve(import.meta.dirname, 'agent', 'index.ts'),
    outDir: resolve(import.meta.dirname, 'dist', 'agent'),
    target: 'node24',
    rollupOptions: { output: { entryFileNames: 'webchat-agent.mjs' } },
  },
  ssr: { noExternal: true },
});
