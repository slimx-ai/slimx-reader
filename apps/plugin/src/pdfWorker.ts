import { connectPdfWorker, setPdfWorker } from '@engine';

let refused = false;

/** Whether PDF pages are drawn on a thread of their own. */
export function hasPdfWorker(): boolean {
  return !refused;
}

/** Start pdf.js's worker from the text in this build. */
export function installPdfWorker(): void {
  setPdfWorker(async (pdfjs) => {
    if (!refused) {
      const { default: code } = await import('virtual:pdf-worker');
      const address = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      try {
        return await connectPdfWorker(pdfjs, () => new Worker(address));
      } catch (error) {
        refused = true;
        console.warn('Reader: the PDF worker did not start. Does the host send "worker-src blob:"? Pages are drawn on the frame’s own thread.', error);
      } finally {
        URL.revokeObjectURL(address);
      }
    }
    // pdf.js takes the code from here instead of loading an address.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import('pdfjs-dist/build/pdf.worker.min.mjs');
    return { stop: () => undefined };
  });
}
