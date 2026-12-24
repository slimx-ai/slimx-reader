import { createRequire } from 'node:module';
import { build } from 'esbuild';
import type { Plugin } from 'vite';
import { API_VERSION, PLUGIN_ID } from './src/protocol';

const WORKER = 'virtual:pdf-worker';

/**
 * The pdf.js worker as the text of a classic script. The frame has an opaque origin: a worker can only
 * be started from a blob there, and a module worker not even from that.
 */
export function classicPdfWorker(): Plugin {
  return {
    name: 'reader-classic-pdf-worker',
    enforce: 'pre',
    resolveId: (id) => (id === WORKER ? `\0${WORKER}` : null),
    async load(id) {
      if (id !== `\0${WORKER}`) return null;
      const result = await build({
        entryPoints: [createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.min.mjs')],
        bundle: true,
        write: false,
        minify: true,
        format: 'iife',
        // A classic script has no `import.meta`. pdf.js uses it only to find files next to itself.
        define: { 'import.meta.url': '""' },
      });
      return `export default ${JSON.stringify(result.outputFiles[0].text)};`;
    },
  };
}

/** Every browser that can run this build reads woff2; the host serves no older font files. */
export function onlyWoff2(): Plugin {
  return {
    name: 'reader-only-woff2',
    enforce: 'pre',
    transform: (code, id) =>
      /katex.*\.css/.test(id) ? code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("[^"]*"\)/g, '') : null,
  };
}

/** `dist/manifest.json`, and a check that the build holds only files the host serves. */
export function pluginManifest(version: string): Plugin {
  return {
    name: 'reader-manifest',
    apply: 'build',
    generateBundle(_, bundle) {
      const refused = Object.keys(bundle).filter((file) => !/\.(?:html|js|css|woff2)$/.test(file));
      if (refused.length) this.error(`The host does not serve ${refused.join(', ')}.`);
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: `${JSON.stringify({ id: PLUGIN_ID, apiVersion: API_VERSION, version, entry: 'index.html' })}\n`,
      });
    },
  };
}
