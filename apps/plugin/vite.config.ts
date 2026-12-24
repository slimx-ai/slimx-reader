import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };
import { classicPdfWorker, onlyWoff2, pluginManifest } from './vite.plugins';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(HERE, '../web/engine');

export default defineConfig({
  // Relative addresses: the build runs from whatever path the host serves it at.
  base: './',
  define: { __READER_VERSION__: JSON.stringify(pkg.version) },
  plugins: [classicPdfWorker(), onlyWoff2(), react(), pluginManifest(pkg.version)],
  resolve: {
    alias: [
      { find: /^@engine$/, replacement: path.join(ENGINE, 'index.ts') },
      { find: /^@engine\//, replacement: `${ENGINE}/` },
    ],
    // The engine lives in apps/web, but the plugin builds with its own packages only.
    dedupe: ['react', 'react-dom', 'pdfjs-dist', 'marked', 'dompurify', 'highlight.js', 'katex', 'mermaid'],
  },
  build: {
    target: 'es2022',
    modulePreload: false,
    assetsInlineLimit: 0,
    // pdf.js, its worker and mermaid are large by nature, and are loaded only when needed.
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
    },
  },
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}'], restoreMocks: true },
});
