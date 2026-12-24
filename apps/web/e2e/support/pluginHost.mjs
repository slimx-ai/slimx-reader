// Serves the built plugin the way docs/integration.md asks for, next to an empty page that plays the host.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILD = process.env.READER_PLUGIN || path.resolve(HERE, '../../../plugin/dist');
const PORT = Number(process.argv[2]);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const policy = (worker) =>
  `sandbox allow-scripts; default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; ${worker}style-src 'self' 'unsafe-inline'; ` +
  `img-src 'self' data: blob:; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`;

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://host');
  if (pathname === '/') {
    response.setHeader('Content-Type', 'text/html');
    response.setHeader('Set-Cookie', 'member=secret');
    return response.end(await readFile(path.join(HERE, 'host.html')));
  }
  // The second address is the same build under a wrong policy, which forbids the background worker.
  const [, folder, name] = /^\/(reader|reader-without-worker)\/([\w./-]+)$/.exec(pathname) ?? [];
  const file = path.join(BUILD, name ?? '');
  const type = TYPES[path.extname(file)];
  const body = name && type && !path.relative(BUILD, file).startsWith('..') && (await readFile(file).catch(() => null));
  if (!body) return response.writeHead(404).end();
  return response.writeHead(200, {
    'Content-Type': type,
    'Content-Security-Policy': policy(folder === 'reader' ? 'worker-src blob:; ' : ''),
    'Access-Control-Allow-Origin': '*',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }).end(body);
}).listen(PORT, '127.0.0.1');
