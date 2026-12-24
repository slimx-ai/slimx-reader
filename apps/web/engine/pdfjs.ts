import type * as PdfJs from 'pdfjs-dist';

// pdf.js is loaded with the first PDF. A failed load is forgotten, so that Retry can load it again.

let loading: Promise<typeof PdfJs> | undefined;
export function loadPdfJs(): Promise<typeof PdfJs> {
  return (loading ??= import('pdfjs-dist').catch((error) => {
    loading = undefined;
    throw error;
  }));
}

/** `worker` is absent when the edition lets pdf.js work on the page's own thread. */
export type PdfWorkerHandle = { worker?: PdfJs.PDFWorker; stop(): void };

const HELLO_LIMIT_MS = 20_000;

/**
 * Start a worker and wait until it answers. pdf.js itself would quietly read the document on the
 * page's thread when its worker does not start, and would never try a worker again.
 */
export async function connectPdfWorker(pdfjs: typeof PdfJs, create: () => Worker): Promise<PdfWorkerHandle> {
  const port = create();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The PDF worker did not answer.')), HELLO_LIMIT_MS);
      port.addEventListener('message', () => (clearTimeout(timer), resolve()), { once: true });
      port.addEventListener('error', () => (clearTimeout(timer), reject(new Error('The PDF worker did not start.'))), { once: true });
    });
  } catch (error) {
    port.terminate();
    throw error;
  }
  const worker = new pdfjs.PDFWorker({ port: port as unknown as null });
  return {
    worker,
    stop() {
      worker.destroy();
      port.terminate();
    },
  };
}

type StartWorker = (pdfjs: typeof PdfJs) => Promise<PdfWorkerHandle>;
let startWorker: StartWorker = (pdfjs) =>
  connectPdfWorker(
    pdfjs,
    () => new Worker(pdfjs.GlobalWorkerOptions.workerSrc || '/pdf.worker.min.mjs', { type: 'module' }),
  );

/** For an edition that cannot load the worker from an address. */
export function setPdfWorker(custom: StartWorker): void {
  startWorker = custom;
}

export function startPdfWorker(pdfjs: typeof PdfJs): Promise<PdfWorkerHandle> {
  return startWorker(pdfjs);
}
