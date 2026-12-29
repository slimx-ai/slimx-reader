'use client';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useReducer, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { classifyPdfLoadError, isTransient, type LoadError } from './loadErrors';
import { markKey, type Mark } from './marks';
import { DEFAULT_SCALE, PdfPages, type FindState, type FocusResult, type FocusTarget } from './PdfPages';
import { PdfSidebar } from './PdfSidebar';
import { loadPdfJs, startPdfWorker, type PdfWorkerHandle } from './pdfjs';
import { RANGE_BYTES, RangeFeed, urlSource, type ByteSource } from './pdfSource';
import { elementScrollView, type ScrollView } from './scrollView';
import { FINDING, Toolbar, type Control } from './Toolbar';

export type PdfView = {
  state: 'loading' | 'ready' | 'error';
  page?: number;
  pages?: number;
  controls: Control[];
  error?: LoadError;
};

export type PdfViewerHandle = {
  /** A control was used, wherever it is drawn. */
  control(id: string, value?: string, zoomId?: number): void;
  /** Bring a mark or a page into view once the document is ready. Null when another request came. */
  focus(target: FocusTarget): Promise<FocusResult | null>;
  pages(): PdfPages | null;
};

/** A document on its way: what it needs is set up in order and taken down together. */
type Opened = { doc: PDFDocumentProxy; pages: PdfPages };

const ZOOM = { min: 0.5, max: 3, step: 0.2 };

/**
 * The PDF viewer of every edition. `source` is an address or anything that reads byte ranges; a new
 * one opens another document. `marks` must keep its identity while nothing changed.
 */
export const PdfViewer = forwardRef<
  PdfViewerHandle,
  {
    source: string | ByteSource;
    marks: Mark[];
    /** Who scrolls. By default the page column does. Must not change. */
    scroll?: ScrollView;
    /** Draw the toolbar here, or leave it to the host (see `PdfView.controls`). */
    toolbar?: boolean;
    sidebarOpen: boolean;
    onSidebar(open: boolean): void;
    onView?(view: PdfView): void;
  }
>(function PdfViewer({ source, marks, scroll, toolbar = true, sidebarOpen, onSidebar, onView }, ref) {
  const column = useRef<HTMLDivElement | null>(null);
  const opened = useRef<Opened | null>(null);
  const feed = useRef<RangeFeed | null>(null);
  const waiting = useRef<Array<() => void>>([]);
  const scale = useRef(DEFAULT_SCALE);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [state, setState] = useState<PdfView['state']>('loading');
  const [error, setError] = useState<LoadError | null>(null);
  /** A part of an open document that could not be read. */
  const [gap, setGap] = useState<LoadError | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [attempt, retry] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    let active = true;
    let worker: PdfWorkerHandle | null = null;
    let doc: PDFDocumentProxy | null = null;
    setState('loading');
    setError(null);
    setGap(null);
    setRetrying(false);

    const open = async () => {
      const pdfjs = await loadPdfJs();
      const bytes = typeof source === 'string' ? await readWithRetry(source) : source;
      if (!active) return;
      worker = await startPdfWorker(pdfjs);
      if (!active) return worker?.stop();
      doc = await new Promise<PDFDocumentProxy>((resolve, reject) => {
        const ranges = new RangeFeed(pdfjs, bytes, {
          failed: (failure) => (opened.current ? setGap(classifyPdfLoadError(failure)) : reject(failure)),
          retrying: (busy) => active && setRetrying(busy),
        });
        feed.current = ranges;
        pdfjs
          .getDocument({
            range: ranges.transport,
            rangeChunkSize: RANGE_BYTES,
            disableAutoFetch: true,
            disableStream: true,
            worker: worker?.worker,
          })
          .promise.then(resolve, reject);
      });
      if (!active || !column.current) return void doc.destroy();
      const pages = new PdfPages(doc, column.current, scroll ?? elementScrollView(column.current), redraw);
      pages.setMarks(latest.current.marks);
      opened.current = { doc, pages };
      await pages.start(scale.current);
      if (!active) return;
      setState('ready');
      waiting.current.splice(0).forEach((resume) => resume());
    };
    const readWithRetry = async (url: string) => {
      try {
        return await urlSource(url);
      } catch (first) {
        if (!active || !isTransient(first)) throw first;
        setRetrying(true);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return urlSource(url).finally(() => active && setRetrying(false));
      }
    };
    open().catch((failure: unknown) => {
      if (!active) return;
      setError(classifyPdfLoadError(failure));
      setState('error');
    });

    return () => {
      active = false;
      feed.current?.stop();
      feed.current = null;
      opened.current?.pages.stop();
      opened.current = null;
      column.current?.replaceChildren();
      const handle = worker;
      void Promise.resolve(doc?.destroy()).catch(() => undefined).then(() => handle?.stop());
    };
  }, [source, attempt]);

  useEffect(() => opened.current?.pages.setMarks(marks), [marks]);

  const pages = opened.current?.pages ?? null;
  const view: PdfView = {
    state,
    controls: controlsOf(state, pages, scale.current, sidebarOpen),
    ...(pages && state === 'ready' ? { page: pages.page, pages: pages.count } : {}),
    ...(error ?? gap ? { error: (error ?? gap)! } : {}),
  };

  const control = (id: string, value?: string, zoomId?: number) => {
    if (id === 'sidebar') return onSidebar(!sidebarOpen);
    if (id === 'retry') return error ? retry() : void (setGap(null), feed.current?.retry());
    const target = opened.current?.pages;
    if (!target) return;
    if (id === 'find' || id === 'find-previous') {
      const text = value ?? target.find?.query ?? '';
      return void (text.trim() ? target.findNext(text, id === 'find' ? 1 : -1) : target.closeFind());
    }
    const step = id === 'zoom-in' ? ZOOM.step : id === 'zoom-out' ? -ZOOM.step : null;
    if (step === null && id !== 'zoom-reset') return;
    const next = step === null ? DEFAULT_SCALE : scale.current + step;
    scale.current = Number(Math.min(ZOOM.max, Math.max(ZOOM.min, next)).toFixed(2));
    target.setScale(scale.current, zoomId);
  };

  const latest = useRef({ marks, control });
  latest.current = { marks, control };

  useImperativeHandle(ref, () => ({
    control: (id, value, zoomId) => latest.current.control(id, value, zoomId),
    pages: () => opened.current?.pages ?? null,
    async focus(target) {
      if (!opened.current) await new Promise<void>((resolve) => waiting.current.push(resolve));
      return opened.current?.pages.focus(target) ?? null;
    },
  }), []);

  const signature = JSON.stringify(view);
  useEffect(() => onView?.(JSON.parse(signature) as PdfView), [signature]);

  const thumbnails = useMemo(
    () => (state === 'ready' ? opened.current?.doc ?? null : null),
    [state, source, attempt],
  );

  return (
    <div className="pdf-viewer" data-scroll={scroll ? 'host' : 'reader'}>
      {toolbar ? <Toolbar controls={view.controls} onControl={control} /> : null}
      {error ? <ErrorPanel error={error} onRetry={() => control('retry')} /> : null}
      {gap ? <ErrorPanel error={gap} part onRetry={() => control('retry')} /> : null}
      {pages?.ambiguous.length ? (
        <AmbiguousMarks marks={pages.ambiguous} onFind={(quote) => control('find', quote)} />
      ) : null}
      <div className="pdf-viewer-body" hidden={state === 'error'}>
        {sidebarOpen && thumbnails && pages ? (
          <PdfSidebar
            doc={thumbnails}
            numPages={pages.count}
            currentPage={pages.page}
            onNavigate={(page) => pages.goToPage(page)}
          />
        ) : null}
        {/* Only pages in here: saved offsets count the text of this element. */}
        <div className="pdf-viewer-page-wrap" ref={column} dir="auto" />
        {state === 'loading' ? (
          <p className="pdf-viewer-loading" role="status">
            {retrying ? 'Retrying to load the PDF…' : 'Loading PDF…'}
          </p>
        ) : null}
      </div>
    </div>
  );
});

function controlsOf(state: PdfView['state'], pages: PdfPages | null, scale: number, sidebar: boolean): Control[] {
  const off = state !== 'ready';
  const find = pages?.find;
  return [
    { id: 'sidebar', kind: 'toggle', label: 'Toggle thumbnails and outline', title: 'Thumbnails and outline', text: '☰', pressed: sidebar },
    {
      id: 'page',
      kind: 'text',
      label: 'Page',
      text: pages && !off ? `Page ${pages.page} / ${pages.count}` : state === 'error' ? 'Not loaded' : 'Loading…',
    },
    { id: 'zoom-out', kind: 'button', label: 'Zoom out', text: '−', disabled: off || scale <= ZOOM.min },
    { id: 'zoom', kind: 'text', label: 'Zoom', text: `${Math.round(scale * 100)}%` },
    { id: 'zoom-in', kind: 'button', label: 'Zoom in', text: '+', disabled: off || scale >= ZOOM.max },
    { id: 'zoom-reset', kind: 'button', label: 'Reset zoom', text: 'Reset', disabled: off },
    {
      id: 'find',
      kind: 'find',
      label: 'Find in document',
      value: find?.query ?? '',
      disabled: off || Boolean(find?.busy),
      status: find ? findStatus(find) : '',
    },
  ];
}

function findStatus(find: FindState): string {
  if (find.busy) return FINDING;
  return find.total ? `${find.index + 1} / ${find.total}` : 'No matches';
}

function ErrorPanel({ error, part = false, onRetry }: { error: LoadError; part?: boolean; onRetry(): void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pdf-viewer-error" data-part={part || undefined} role="alert">
      <p className="pdf-viewer-error-message">
        {part ? 'A part of this document could not be read, so some pages stay empty.' : error.message}
      </p>
      <p className="pdf-viewer-error-recovery">{part ? error.message : error.recovery}</p>
      <div className="pdf-viewer-error-actions">
        {error.retryable || part ? (
          <button type="button" className="secondary-button" onClick={onRetry}>
            Retry
          </button>
        ) : null}
        {error.detail ? (
          <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : 'Details'}
          </button>
        ) : null}
      </div>
      {open ? (
        <pre className="pdf-viewer-error-details" data-error-code={error.code}>
          {[error.code, error.status ? `HTTP ${error.status}` : '', error.detail].filter(Boolean).join('\n')}
        </pre>
      ) : null}
    </div>
  );
}

const KIND_NAME = { highlight: 'Highlight', comment: 'Comment', question: 'Question', task: 'Task' };

function AmbiguousMarks({ marks, onFind }: { marks: Mark[]; onFind(quote: string): void }) {
  return (
    <details className="pdf-viewer-ambiguous">
      <summary>
        Location ambiguous · {marks.length} saved {marks.length === 1 ? 'mark matches' : 'marks match'} more than one
        place
      </summary>
      <p>These were saved without a page. They are not shown on the page until you find the passage and mark it again.</p>
      <ul>
        {marks.map((mark) => (
          <li key={markKey(mark)}>
            <span className="pdf-viewer-kind">{KIND_NAME[mark.kind]}</span> “{clip(mark.quote)}”{' '}
            <button type="button" className="text-button" onClick={() => onFind(mark.quote)}>
              Find
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function clip(quote: string): string {
  const text = quote.replace(/\s+/g, ' ').trim();
  return text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text;
}
