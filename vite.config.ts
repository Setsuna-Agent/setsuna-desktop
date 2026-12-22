import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { createFeaturePackageSourceAliases } from './scripts/feature-package-aliases.js';

const rootDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // Keep the package's relative worker/WASM URLs intact in Vite 6's dev optimizer.
    exclude: ['@silurus/ooxml'],
    // Babel 7 reads this opt-in at import time. Neither the renderer nor the
    // answer Worker has Node's process global in the dev server.
    esbuildOptions: { define: { 'process.env.BABEL_TYPES_8_BREAKING': 'false' } },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    // Transform the first screen while Electron builds and starts its services.
    warmup: {
      clientFiles: ['./apps/desktop/renderer/src/main.tsx'],
    },
  },
  resolve: {
    alias: [
      // OpenUI's native entry has identical renderer exports without the automatic
      // web devtools mount/CDN loader. Keep this scoped to OpenUI, not React itself.
      { find: /^@openuidev\/react-lang$/, replacement: resolve(dirname(createRequire(import.meta.url).resolve('@openuidev/react-lang')), 'index.native.mjs') },
      // xterm 6's pre-minified ESM crashes on Vim's DECRQM after production
      // optimization. Its CJS build preserves the parser; keep CSS paths intact.
      // https://github.com/xtermjs/xterm.js/issues/5800
      { find: /^@xterm\/xterm$/, replacement: createRequire(import.meta.url).resolve('@xterm/xterm') },
      ...Object.entries({
        '@renderer': resolve(rootDir, 'apps/desktop/renderer/src'),
        '@setsuna-desktop/contracts': resolve(rootDir, 'packages/contracts/src/index.ts'),
        '@setsuna-desktop/renderer-ui/theme.css?raw': resolve(rootDir, 'packages/renderer-ui/src/styles/theme.css?raw'),
        '@setsuna-desktop/renderer-ui/theme.css': resolve(rootDir, 'packages/renderer-ui/src/styles/theme.css'),
        '@setsuna-desktop/feature-core': resolve(rootDir, 'packages/feature-core/src'),
        '@setsuna-desktop/renderer-contracts': resolve(rootDir, 'packages/renderer-contracts/src'),
        '@setsuna-desktop/renderer-ui/styles.css': resolve(rootDir, 'packages/renderer-ui/src/styles/index.css'),
        '@setsuna-desktop/renderer-ui/color': resolve(rootDir, 'packages/renderer-ui/src/color-picker/color.ts'),
        '@setsuna-desktop/renderer-ui/pointer-drag': resolve(rootDir, 'packages/renderer-ui/src/drag/track-pointer-drag.ts'),
        '@setsuna-desktop/renderer-ui/openui-theme': resolve(rootDir, 'packages/renderer-ui/src/openui-theme.ts'),
        '@setsuna-desktop/renderer-ui': resolve(rootDir, 'packages/renderer-ui/src/index.ts'),
        ...createFeaturePackageSourceAliases(rootDir),
      }).map(([find, replacement]) => ({ find, replacement })),
    ],
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@xterm')) return 'xterm';
          return undefined;
        },
      },
    },
  },
});
