// @vitest-environment node
import type * as PdfJs from 'pdfjs-dist';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadFailure, classifyPdfLoadError } from './loadErrors';
import { RANGE_BYTES, RangeFeed, urlSource, type ByteSource } from './pdfSource';

/** pdf.js as far as the feed knows it: it asks for a range and receives one. */
function feed(read: ByteSource['read'], length = 10 * RANGE_BYTES) {
  const received: [begin: number, bytes: number][] = [];
  const failures: unknown[] = [];
  class Transport {
    requestDataRange: (begin: number, end: number) => void = () => {};
    onDataRange(begin: number, bytes: Uint8Array) { received.push([begin, bytes.byteLength]); }
  }
  const calls = vi.fn(read);
  const ranges = new RangeFeed({ PDFDataRangeTransport: Transport } as unknown as typeof PdfJs, { length, read: calls }, {
    failed: (error) => failures.push(error),
    retrying: () => {},
  });
  return { ranges, received, failures, calls, ask: (begin: number, end: number) => ranges.transport.requestDataRange(begin, end) };
}
const bytes = async (start: number, end: number) => new ArrayBuffer(end - start);
const refuse = (status: number) => async (): Promise<ArrayBuffer> => { throw new ReadFailure('refused', { status }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the pieces of a PDF', () => {
  it('arrive as one range, however many reads it takes', async () => {
    const { ask, received, calls } = feed(bytes);
    ask(0, 2.5 * RANGE_BYTES);
    await vi.runAllTimersAsync();
    expect(calls).toHaveBeenCalledTimes(3);
    expect(received).toEqual([[0, 2.5 * RANGE_BYTES]]);
  });

  it('are never read more than six at a time', async () => {
    let [open, most] = [0, 0];
    const { ask, received } = feed(async (start, end) => {
      most = Math.max(most, (open += 1));
      await new Promise((resolve) => setTimeout(resolve, 10));
      open -= 1;
      return new ArrayBuffer(end - start);
    }, 20 * RANGE_BYTES);
    ask(0, 20 * RANGE_BYTES);
    await vi.runAllTimersAsync();
    expect(most).toBe(6);
    expect(received).toHaveLength(1);
  });

  it.each([0, 408, 429, 500, 503])('are asked for once more after a passing failure (%i)', async (status) => {
    let tries = 0;
    const { ask, received, failures } = feed(async (start, end) => {
      if ((tries += 1) === 1) throw new ReadFailure('busy', { status });
      return new ArrayBuffer(end - start);
    });
    ask(0, 100);
    await vi.runAllTimersAsync();
    expect([tries, received.length, failures.length]).toEqual([2, 1, 0]);
  });

  it.each([401, 403, 404, 410, 416])('are not asked for again after a refusal (%i)', async (status) => {
    const { ask, received, failures, calls } = feed(refuse(status));
    ask(0, 100);
    await vi.runAllTimersAsync();
    expect([calls.mock.calls.length, received.length, failures.length]).toEqual([1, 0, 1]);
  });

  it.each([['too few', 99], ['too many', 101], ['no', 0]])('with %s bytes are never drawn', async (_name, length) => {
    const { ask, received, failures } = feed(async () => new ArrayBuffer(length));
    ask(0, 100);
    await vi.runAllTimersAsync();
    expect(received).toEqual([]);
    expect(classifyPdfLoadError(failures[0])).toMatchObject({ code: 'changed', retryable: false });
  });

  it('that failed are the only ones asked for by Retry', async () => {
    let broken = true;
    const { ask, ranges, received, calls } = feed((start, end) => (broken && start === 100 ? refuse(500)() : bytes(start, end)));
    ask(0, 100);
    ask(100, 200);
    await vi.runAllTimersAsync();
    expect(received).toEqual([[0, 100]]);
    broken = false;
    calls.mockClear();
    ranges.retry();
    await vi.runAllTimersAsync();
    expect(calls.mock.calls).toEqual([[100, 200]]);
    expect(received).toEqual([[0, 100], [100, 100]]);
  });

  it('are dropped when the document was closed meanwhile', async () => {
    const { ask, ranges, received, failures } = feed(bytes);
    ask(0, 100);
    ranges.stop();
    await vi.runAllTimersAsync();
    expect([received, failures]).toEqual([[], []]);
  });
});

describe('a file at an address', () => {
  const FILE = Uint8Array.from({ length: RANGE_BYTES * 2 }, (_, i) => i % 251);
  const server = (tag: () => string, ranges = true) =>
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { headers?: { Range?: string } }) => {
      const [, start, end] = /(\d+)-(\d+)/.exec(init?.headers?.Range ?? '')?.map(Number) ?? [];
      return ranges
        ? new Response(FILE.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${FILE.length}`, ETag: tag() } })
        : new Response(FILE);
    }));
  const same = (got: ArrayBuffer, start: number, end: number) => expect(new Uint8Array(got)).toEqual(FILE.slice(start, end));

  it('is read piece by piece', async () => {
    server(() => 'a');
    const source = await urlSource('/file');
    expect(source.length).toBe(FILE.length);
    same(await source.read(RANGE_BYTES + 5, RANGE_BYTES + 50), RANGE_BYTES + 5, RANGE_BYTES + 50);
  });

  it('is read whole from a server without ranges', async () => {
    server(() => 'a', false);
    const source = await urlSource('/file');
    expect(source.length).toBe(FILE.length);
    same(await source.read(5, 50), 5, 50);
  });

  it('is never mixed with a newer version of itself', async () => {
    let version = 'a';
    server(() => version);
    const source = await urlSource('/file');
    version = 'b';
    await expect(source.read(RANGE_BYTES, RANGE_BYTES + 10)).rejects.toMatchObject({ code: 'changed' });
  });
});
