import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const root = resolve(import.meta.dirname, 'client');
const apiServer = `http://localhost:${process.env.PORT ?? 3000}`;

/**
 * The browsers the build must run in, for the page's JavaScript and CSS (D-052). Vite's default
 * starts at Safari 16.4, and Lightning CSS then writes `max-width` media queries as `width<=` ranges,
 * which Safari before 16.4 ignores: iPhones on older iOS got the desktop layout. The floor is iOS 15.4,
 * the first that has `<dialog>` and `Array.prototype.at`.
 */
export const browserTargets = ['chrome111', 'edge111', 'firefox114', 'safari15.4', 'ios15.4'];

function serviceWorkerInDev(): Plugin {
  return {
    name: 'webchat-service-worker-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/sw.js', (_req, res, next) => {
        server
          .transformRequest('/src/sw.ts')
          .then((result) => {
            if (!result) return next();
            res.setHeader('Content-Type', 'text/javascript');
            res.setHeader('Cache-Control', 'no-cache');
            res.end(result.code);
          })
          .catch(next);
      });
    },
  };
}

function preloadEntry(): Plugin {
  return {
    name: 'webchat-preload-entry',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html
          .replace('rel="stylesheet"', 'rel="preload" as="style"')
          .replace(/<script type="module" crossorigin src="([^"]+)">/, '<link rel="modulepreload" crossorigin href="$1">\n    $&'),
    },
  };
}

export default defineConfig({
  root,
  plugins: [react(), serviceWorkerInDev(), preloadEntry()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist', 'client'),
    emptyOutDir: true,
    target: browserTargets,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': apiServer,
    },
  },
});
