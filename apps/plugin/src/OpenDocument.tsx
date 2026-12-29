import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  elementScrollView,
  flash,
  land,
  marksAt,
  markElements,
  PdfViewer,
  TextDocument,
  watchSelection,
  type ByteSource,
  type Mark,
  type PdfView,
  type PdfViewerHandle,
  type ScrollView,
  type TextOptions,
} from '@engine';
import { HostScroll } from './hostScroll';
import { watchLayout, type LayoutWatch } from './layout';
import { hasPdfWorker } from './pdfWorker';
import type { DocumentPayload, HostMessages, ReaderMessages } from './protocol';
import type { HostSession } from './session';

export type OpenDocumentHandle = {
  viewport(top: number, height: number): void;
  control(id: string, value?: string, zoomId?: number): void;
  focus(wanted: HostMessages['focus']): void;
};

/** What has a use of its own for a click or the space bar. */
const CONTROLS = 'a[href], button, input, summary';

type Event = Exclude<keyof ReaderMessages, 'ready' | 'request'>;
/** `send` adds the key. */
type Unkeyed<Payload> = Payload extends unknown ? Omit<Payload, 'documentKey'> : never;

/** One document for as long as it has the same key. */
export const OpenDocument = forwardRef<
  OpenDocumentHandle,
  { session: HostSession; doc: DocumentPayload; marks: Mark[]; revision: number }
>(function OpenDocument({ session, doc, marks, revision }, ref) {
  const { documentKey, kind } = doc;
  const byHost = doc.scroll === 'host';
  const root = useRef<HTMLDivElement | null>(null);
  const pdf = useRef<PdfViewerHandle | null>(null);
  const [sidebar, setSidebar] = useState(doc.preferences.sidebarOpen ?? false);

  const send = <T extends Event>(type: T, payload: Unkeyed<ReaderMessages[T]>) =>
    session.send(type, { documentKey, ...payload } as unknown as ReaderMessages[T]);

  const drawing = useRef<LayoutWatch | null>(null);
  const hostScroll = useMemo(() => {
    if (!byHost) return null;
    return new HostScroll((reveal, zoom) => {
      drawing.current?.flush(zoom);
      send('reveal', reveal);
    });
  }, [byHost]);
  const content = () =>
    root.current?.querySelector<HTMLElement>(kind === 'pdf' ? '.pdf-viewer-page-wrap' : '[data-reader-text]') ?? null;

  // ── What the document is read from ───────────────────────────────────────────────────────────

  const { length, version } = doc.bytes ?? { length: 0, version: undefined };
  const source = useMemo<ByteSource>(
    () => ({
      length,
      read: async (start, end) => (await session.request(documentKey, 'bytes.read', { start, end })).bytes,
    }),
    [session, documentKey, length, version],
  );
  const options = useMemo<TextOptions>(
    () => ({
      breaks: true,
      figures: true,
      images: {
        external: doc.images,
        async read(src) {
          const { bytes, type } = await session.request(documentKey, 'image.read', { src });
          if (!/^image\//.test(type)) throw new Error('Not an image.');
          return new Blob([bytes], { type });
        },
      },
    }),
    [session, documentKey, doc.images],
  );

  useEffect(() => setSidebar(doc.preferences.sidebarOpen ?? false), [doc.preferences.sidebarOpen]);
  const onSidebar = (open: boolean) => {
    setSidebar(open);
    session.request(documentKey, 'preferences.write', { sidebarOpen: open }).catch(() => undefined);
  };

  // ── Going to a mark or a page ────────────────────────────────────────────────────────────────

  /** Resolves when the text is final and marks have their place. A PDF waits for itself. */
  const drawn = useRef<{ done: boolean; waiting: Array<() => void> }>({ done: false, waiting: [] });
  const wanted = useRef(0);
  const onDrawn = () => {
    drawn.current.done = true;
    drawn.current.waiting.splice(0).forEach((resume) => resume());
    send('view', { state: 'ready', controls: [] });
  };
  const textScroll = (): ScrollView => hostScroll ?? elementScrollView(root.current!);

  useImperativeHandle(ref, () => ({
    viewport: (top, height) => hostScroll?.moved(top, height),
    control: (id, value, zoomId) => pdf.current?.control(id, value, zoomId),
    async focus({ token, mark, page }) {
      if (kind === 'pdf') {
        const result = await pdf.current!.focus({ mark, page });
        if (result) send('focused', { token, ...result });
        return;
      }
      const mine = (wanted.current += 1);
      if (!drawn.current.done) await new Promise<void>((resume) => drawn.current.waiting.push(resume));
      if (mine !== wanted.current) return;
      const elements = mark ? markElements(root.current!, mark) : [];
      const shown =
        elements.length > 0 &&
        (await land(textScroll(), {
          box: () => elements[0].getClientRects()[0] ?? elements[0].getBoundingClientRect(),
          align: () => 'center',
          cancelled: () => mine !== wanted.current || !elements[0].isConnected,
        }));
      if (mine !== wanted.current) return;
      if (shown) flash(elements);
      send('focused', { token, outcome: shown ? 'shown' : 'unavailable' });
    },
  }));
  useEffect(() => () => void (wanted.current += 1), []);

  // ── What happens in the document ─────────────────────────────────────────────────────────────

  useEffect(() => {
    const stopWatching = watchSelection(content, ({ selection, reason }) => {
      if (!selection) return send('selection', { empty: true, ...(reason && { reason }) });
      const { quote, start, end, page, rects, box } = selection;
      send('selection', { quote, start, end, box, ...(page && { page, rects }) });
    });
    const stopFollowing = hostScroll?.followDrag();

    const onPress = () => send('press', {});
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') return send('key', { key: 'Escape' });
      if (event.key !== ' ' || !hostScroll || (event.target as Element).closest(CONTROLS)) return;
      event.preventDefault();
      hostScroll.turn(event.shiftKey ? -1 : 1);
    };
    const onClick = (event: MouseEvent) => {
      const element = content();
      const target = event.target as Element | null;
      if (event.button !== 0 || !element?.contains(target) || target?.closest(CONTROLS)) return;
      if (!window.getSelection()?.isCollapsed) return;
      const { marks: pressed, box } = marksAt(element, event.clientX, event.clientY);
      if (box) send('activate', { marks: pressed, box });
    };
    document.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      stopWatching();
      stopFollowing?.();
      document.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [hostScroll]);

  // ── What the host has to know about the drawing ──────────────────────────────────────────────

  const latest = useRef({ marks, revision });
  latest.current = { marks, revision };
  useEffect(() => {
    const watch = watchLayout(root.current!, {
      content,
      byHost,
      pages: () => pdf.current?.pages() ?? null,
      marks: () => latest.current,
      report: (layout) => send('layout', layout),
    });
    drawing.current = watch;
    return watch.stop;
  }, [byHost]);

  const onView = (view: PdfView) => send('view', { ...view, ...(hasPdfWorker() ? {} : { worker: false }) });

  return (
    <div className="reader-frame" data-scroll={doc.scroll} data-kind={kind} ref={root}>
      {kind === 'pdf' ? (
        <PdfViewer
          ref={pdf}
          source={source}
          marks={marks}
          scroll={hostScroll ?? undefined}
          toolbar={doc.bar === 'reader'}
          sidebarOpen={sidebar}
          onSidebar={onSidebar}
          onView={onView}
        />
      ) : (
        <TextDocument
          kind={kind}
          text={doc.text!}
          marks={marks}
          options={options}
          onDrawn={onDrawn}
          onAnchor={(target) => textScroll().reveal(target.getBoundingClientRect(), 'start', true)}
          // Sent at once: the host opens a link only while the press is fresh.
          onLink={({ href }) => void session.request(documentKey, 'link.open', { href }).catch(() => undefined)}
        />
      )}
    </div>
  );
});
