import type * as PdfJs from 'pdfjs-dist';
import { ReadFailure, isTransient } from './loadErrors';

// Where a PDF's bytes come from. pdf.js asks for ranges, so a long document opens on its first page.

export interface ByteSource {
  readonly length: number;
  /** Exactly the bytes `[start, end)`, or a `ReadFailure`. */
  read(start: number, end: number): Promise<ArrayBuffer>;
}

export const RANGE_BYTES = 256 * 1024;
const MAX_READS = 6;
const RETRY_DELAY_MS = 1000;

export function blobSource(blob: Blob): ByteSource {
  return { length: blob.size, read: (start, end) => blob.slice(start, end).arrayBuffer() };
}

/** Read an address by byte ranges, or as a whole when its server has none. */
export async function urlSource(url: string): Promise<ByteSource> {
  const get = async (start: number, end: number) => {
    const init = url.startsWith('blob:') ? undefined : { headers: { Range: `bytes=${start}-${end - 1}` } };
    const response = await fetch(url, init).catch((error: Error) => {
      throw new ReadFailure(error.message);
    });
    if (!response.ok) throw new ReadFailure(`HTTP ${response.status}`, { status: response.status });
    return response;
  };
  const first = await get(0, RANGE_BYTES);
  const total = Number(/\/(\d+)$/.exec(first.headers.get('Content-Range') ?? '')?.[1]);
  if (first.status !== 206 || !total) return blobSource(await first.blob());

  const etag = first.headers.get('ETag');
  const head = await first.arrayBuffer();
  return {
    length: total,
    async read(start, end) {
      if (end <= head.byteLength) return head.slice(start, end);
      const response = await get(start, end);
      if (response.headers.get('ETag') !== etag) throw new ReadFailure('ETag changed', { code: 'changed' });
      return response.arrayBuffer();
    },
  };
}

/**
 * Feeds ranges to pdf.js. pdf.js has no way to hear that a range failed: it would wait for ever and
 * show an empty page. So a failed range is kept here, reported, and asked for again by `retry`.
 */
export class RangeFeed {
  readonly transport: PdfJs.PDFDataRangeTransport;
  private failed: Array<[number, number]> = [];
  private waiting: Array<() => void> = [];
  private reading = 0;
  private stopped = false;

  constructor(
    pdfjs: typeof PdfJs,
    private readonly source: ByteSource,
    private readonly on: { failed(error: unknown): void; retrying(active: boolean): void },
  ) {
    this.transport = new pdfjs.PDFDataRangeTransport(source.length, null);
    this.transport.requestDataRange = (begin, end) => void this.fill(begin, end);
  }

  retry(): void {
    for (const [begin, end] of this.failed.splice(0)) void this.fill(begin, end);
  }

  stop(): void {
    this.stopped = true;
    this.failed = [];
  }

  private async fill(begin: number, end: number): Promise<void> {
    try {
      const parts: Array<Promise<ArrayBuffer>> = [];
      for (let at = begin; at < end; at += RANGE_BYTES) parts.push(this.read(at, Math.min(at + RANGE_BYTES, end)));
      const chunks = await Promise.all(parts);
      if (this.stopped) return;
      const bytes = new Uint8Array(end - begin);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(new Uint8Array(chunk), offset);
        offset += chunk.byteLength;
      }
      this.transport.onDataRange(begin, bytes);
    } catch (error) {
      if (this.stopped) return;
      this.failed.push([begin, end]);
      this.on.failed(error);
    }
  }

  private async read(start: number, end: number): Promise<ArrayBuffer> {
    if (this.reading >= MAX_READS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.reading += 1;
    try {
      return await this.once(start, end).catch(async (first: unknown) => {
        if (this.stopped || !isTransient(first)) throw first;
        this.on.retrying(true);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        return this.once(start, end).finally(() => this.on.retrying(false));
      });
    } finally {
      this.reading -= 1;
      this.waiting.shift()?.();
    }
  }

  private async once(start: number, end: number): Promise<ArrayBuffer> {
    const bytes = await this.source.read(start, end);
    if (bytes.byteLength !== end - start) {
      throw new ReadFailure(`Expected ${end - start} bytes, received ${bytes.byteLength}`, { code: 'changed' });
    }
    return bytes;
  }
}
