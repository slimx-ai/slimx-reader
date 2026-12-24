import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';

const FIRST = 64 * 1024;

/**
 * Takes the place of the server's file address. A request for the whole file gets its beginning and
 * then stalls, as on a slow line, so the Reader has to ask for the pieces it needs. `fate` decides what
 * happens to the piece that starts at a position.
 */
export async function slowFile(page: Page, file: Buffer, fate: (start: number) => 'arrives' | 'stalls' | 'fails') {
  const server = createServer((request, response) => {
    const allow = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
      'Accept-Ranges': 'bytes',
    };
    const range = /bytes=(\d+)-(\d+)/.exec(request.headers.range ?? '');
    if (!range) {
      response.writeHead(200, { ...allow, 'Content-Type': 'application/pdf', 'Content-Length': file.length });
      return response.write(file.subarray(0, FIRST));
    }
    const [start, end] = [Number(range[1]), Math.min(Number(range[2]) + 1, file.length)];
    if (fate(start) === 'stalls') return undefined;
    if (fate(start) === 'fails') return response.writeHead(500, allow).end();
    response.writeHead(206, { ...allow, 'Content-Range': `bytes ${start}-${end - 1}/${file.length}`, 'Content-Length': end - start });
    return response.end(file.subarray(start, end));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await page.route('**/documents/*/file', (route) =>
    route.request().method() === 'OPTIONS'
      ? route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'range' } })
      : route.continue({ url: `http://127.0.0.1:${port}/` }));
  page.once('close', () => { server.closeAllConnections(); server.close(); });
}
