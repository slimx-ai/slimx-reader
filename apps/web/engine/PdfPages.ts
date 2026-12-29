import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { quoteOccurrences } from './annotationRendering';
import {
  MARKS_PAINTED_EVENT,
  flash,
  markElements,
  markKey,
  type Box,
  type Mark,
  type MarkRef,
} from './marks';
import { anchoredLines, rangeLines, renderPdfPageOverlay } from './pdfAnnotationOverlay';
import { countMatches, findMatchRanges, normalizeForFind } from './pdfFind';
import { loadPdfJs } from './pdfjs';
import { attachTextLayerSelectionGuard } from './pdfTextLayerSelection';
import { land, type ScrollView } from './scrollView';

// The page column of one open PDF: sizes, drawing, marks, landing and find. No React in here.
//
// Every page has a wrapper of the right size from the start, so the scroll height, the page number
// and every jump are right before a page is drawn. A long document draws only the pages near the
// visible part and drops them again when they are far away.

export const DEFAULT_SCALE = 1.2;
/** Up to this many pages, all are drawn and kept. */
const EAGER_PAGES = 20;
/** How far outside the visible part a page is drawn. */
const OVERSCAN_PX = 1200;

type Size = { width: number; height: number };
type Drawing = { stopped: boolean; task?: RenderTask; textLayer: Promise<HTMLElement | null> };
type Placement = number | 'ambiguous' | 'missing';

export type FocusTarget = { mark?: MarkRef | null; page?: number | null };
export type FocusResult = {
  outcome: 'shown' | 'ambiguous' | 'unavailable' | 'no-page';
  page?: number;
  pages?: number;
};
export type FindState = { query: string; busy: boolean; index: number; total: number; page: number };
/** Where a mark is on screen, drawn or not. */
export type PlacedMark = MarkRef & { page: number; lines: Box[] };

export class PdfPages {
  readonly count: number;
  page = 1;
  scale = DEFAULT_SCALE;
  ambiguous: Mark[] = [];
  find: FindState | null = null;

  private readonly wraps: HTMLElement[] = [];
  private readonly sizes: Array<Size | undefined> = [];
  private readonly texts = new Map<number, Promise<string>>();
  private readonly drawings = new Map<number, Drawing>();
  private readonly placements = new Map<string, Placement>();
  private readonly long: boolean;
  private marks: Mark[] = [];
  private paintable: Mark[] = [];
  private placing: Promise<void> = Promise.resolve();
  private hits: Array<{ page: number; nth: number }> = [];
  private landing = 0;
  /** A page that is being gone to is not dropped on the way. */
  private kept = 0;
  private frame = 0;
  private stopped = false;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly column: HTMLElement,
    private readonly view: ScrollView,
    /** Something a toolbar shows has changed. */
    private readonly changed: () => void,
  ) {
    this.count = doc.numPages;
    this.long = this.count > EAGER_PAGES;
    this.unsubscribe = view.subscribe(() => this.schedule());
  }

  async start(scale: number): Promise<void> {
    this.scale = scale;
    const first = await this.doc.getPage(1);
    if (this.stopped) return;
    this.sizes[1] = unscaled(first);
    this.column.replaceChildren();
    for (let n = 1; n <= this.count; n += 1) {
      const wrap = document.createElement('div');
      wrap.className = 'pdf-viewer-page-canvas';
      wrap.dataset.page = String(n);
      this.wraps[n] = wrap;
      this.applySize(n);
      this.column.append(wrap);
    }
    this.schedule();
    if (!this.long) void this.drawShort();
  }

  /** A short document learns all its page sizes at once, and is then drawn as a whole. */
  private async drawShort(): Promise<void> {
    await Promise.all(this.pageNumbers().map((n) => this.measure(n).catch(() => undefined)));
    await this.drawAll();
  }

  stop(): void {
    this.stopped = true;
    this.landing += 1;
    this.unsubscribe();
    cancelAnimationFrame(this.frame);
    for (const n of [...this.drawings.keys()]) this.drop(n);
  }

  // ── Sizes ────────────────────────────────────────────────────────────────────────────────────

  private pageNumbers(): number[] {
    return Array.from({ length: this.count }, (_, index) => index + 1);
  }

  private async measure(n: number): Promise<PDFPageProxy> {
    const page = await this.doc.getPage(n);
    const size = unscaled(page);
    const known = this.sizes[n];
    if (this.stopped || (known && known.width === size.width && known.height === size.height)) return page;
    const before = this.box(n);
    this.sizes[n] = size;
    this.applySize(n);
    // A page above the visible part that turns out taller must not push the text the member reads.
    const grown = this.box(n).height - before.height;
    const band = this.view.band();
    if (grown && before.top + before.height <= band.top && this.columnBottom() > band.top) {
      this.view.reveal({ top: band.top + grown, height: band.bottom - band.top }, 'start', false);
    }
    this.moved();
    return page;
  }

  private applySize(n: number): void {
    // An unmeasured page is assumed to be like the first one.
    const size = this.sizes[n] ?? this.sizes[1]!;
    this.wraps[n].style.width = `${size.width * this.scale}px`;
    this.wraps[n].style.height = `${size.height * this.scale}px`;
  }

  private box(n: number): DOMRect {
    return this.wraps[n].getBoundingClientRect();
  }

  private columnBottom(): number {
    return this.column.getBoundingClientRect().bottom;
  }

  setScale(scale: number, zoomId?: number): void {
    if (scale === this.scale || !this.wraps.length) return;
    const band = this.view.band();
    const page = this.page;
    const before = this.box(page);
    const share = before.height ? (band.top - before.top) / before.height : 0;
    const numbers = this.pageNumbers();
    // Only the host knows where the user moved while this command was in flight.
    // Include undrawn sheets, which have a sized wrapper but no layout block.
    const prior = zoomId === undefined ? undefined : numbers.map((n) => this.box(n));
    this.scale = scale;
    for (const n of numbers) this.applySize(n);
    for (const n of [...this.drawings.keys()]) this.drop(n, true);
    const after = this.box(page);
    const sheets = prior?.map((old, i): [number, number, number, number] => {
      const current = this.box(numbers[i]);
      return [old.top, old.height, current.top, current.height];
    });
    this.view.reveal(
      { top: after.top + share * after.height, height: band.bottom - band.top },
      'start',
      false,
      zoomId !== undefined && sheets ? { zoomId, sheets } : undefined,
    );
    this.moved();
    this.changed();
    if (this.long) this.schedule();
    else void this.drawAll();
  }

  private async drawAll(): Promise<void> {
    const scale = this.scale;
    // The page that is read comes first.
    for (const n of [this.page, ...this.pageNumbers()]) {
      if (this.stopped || scale !== this.scale) return;
      await this.draw(n);
    }
  }

  // ── Drawing ──────────────────────────────────────────────────────────────────────────────────

  private schedule(): void {
    if (this.frame || this.stopped) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.follow();
    });
  }

  /** After a scroll or a resize: which page is read, and which pages must be drawn. */
  private follow(): void {
    if (this.stopped || !this.wraps.length) return;
    const band = this.view.band();
    let most = 0;
    let current = this.page;
    for (const n of this.pageNumbers()) {
      const box = this.box(n);
      const seen = Math.min(box.bottom, band.bottom) - Math.max(box.top, band.top);
      if (seen > most) {
        most = seen;
        current = n;
      }
      if (!this.long) continue;
      if (box.bottom >= band.top - OVERSCAN_PX && box.top <= band.bottom + OVERSCAN_PX) void this.draw(n);
      else if (n !== this.kept && !holdsSelection(this.wraps[n])) this.drop(n);
    }
    if (current !== this.page) {
      this.page = current;
      this.changed();
    }
    this.moved();
  }

  /** Draw a page once. Resolves when its picture and its marks with rectangles are there. */
  private async draw(n: number): Promise<void> {
    if (this.drawings.has(n) || this.stopped) return;
    let textReady: (layer: HTMLElement | null) => void = () => undefined;
    const drawing: Drawing = { stopped: false, textLayer: new Promise((resolve) => (textReady = resolve)) };
    this.drawings.set(n, drawing);
    const wrap = this.wraps[n];
    try {
      const page = await this.measure(n);
      if (drawing.stopped) return textReady(null);
      const viewport = page.getViewport({ scale: this.scale });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const overlay = layer('pdf-annotation-layer');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.style.pointerEvents = 'none';
      const textLayer = layer('pdf-viewer-text-layer textLayer');
      // pdf.js places every piece of text with this variable. Without it they all lie on one spot.
      textLayer.style.setProperty('--scale-factor', String(this.scale));
      const context = canvas.getContext('2d');
      if (context) {
        drawing.task = page.render({ canvasContext: context, viewport });
        await drawing.task.promise;
      }
      if (drawing.stopped) return textReady(null);
      wrap.replaceChildren(canvas, overlay, textLayer);
      wrap.removeAttribute('aria-label');
      delete wrap.dataset.failed;
      this.paint(n);
      // Slow text must not hold up the next page.
      void this.drawText(n, page, textLayer, drawing).then(textReady);
    } catch (error) {
      textReady(null);
      if (drawing.stopped) return;
      this.drawings.delete(n);
      wrap.replaceChildren();
      // In an attribute, not as text: the text of the column is what saved offsets count.
      wrap.dataset.failed = '';
      wrap.setAttribute('aria-label', `Page ${n} could not be drawn.`);
      console.warn(`Reader: page ${n} could not be drawn.`, error);
    }
  }

  private async drawText(
    n: number,
    page: PDFPageProxy,
    container: HTMLElement,
    drawing: Drawing,
  ): Promise<HTMLElement | null> {
    try {
      const [{ TextLayer }, content] = await Promise.all([loadPdfJs(), page.getTextContent()]);
      if (drawing.stopped) return null;
      const viewport = page.getViewport({ scale: this.scale });
      await new TextLayer({ textContentSource: content, container, viewport }).render();
      if (drawing.stopped) return null;
      attachTextLayerSelectionGuard(container);
      this.paint(n);
      return container;
    } catch {
      return null; // The picture and the marks with rectangles remain usable.
    }
  }

  /** Forget a drawn page. Its wrapper stays, so nothing moves. */
  private drop(n: number, keepPicture = false): void {
    const drawing = this.drawings.get(n);
    if (!drawing) return;
    drawing.stopped = true;
    drawing.task?.cancel();
    this.drawings.delete(n);
    const picture = keepPicture ? this.wraps[n].querySelector('canvas') : null;
    // While a new size is drawn, the old picture is stretched to it.
    this.wraps[n].replaceChildren(...(picture ? [picture] : []));
  }

  // ── Marks ────────────────────────────────────────────────────────────────────────────────────

  setMarks(marks: Mark[]): void {
    this.marks = marks;
    this.sortMarks();
    for (const n of this.drawings.keys()) this.paint(n);
    this.placing = this.place();
  }

  /** Marks that may be drawn: those with a page, and older ones once their one page is known. */
  private sortMarks(): void {
    this.paintable = this.marks.flatMap((mark) => {
      if (mark.pdf) return [mark];
      const page = this.placements.get(placementKey(mark));
      return typeof page === 'number' ? [{ ...mark, pdf: { pageStart: page, pageEnd: page, rects: [] } }] : [];
    });
    this.ambiguous = this.marks.filter(
      (mark) => !mark.pdf && this.placements.get(placementKey(mark)) === 'ambiguous',
    );
    this.changed();
  }

  /** Find the page of marks saved without one. Only a quote that occurs once has a place. */
  private async place(): Promise<void> {
    const open = this.marks.filter((mark) => !mark.pdf && mark.quote && !this.placements.has(placementKey(mark)));
    if (!open.length) return;
    const found = open.map(() => ({ count: 0, page: 0 }));
    for (const n of this.pageNumbers()) {
      const text = await this.text(n);
      if (this.stopped) return;
      open.forEach((mark, index) => {
        const count = quoteOccurrences(text, mark.quote);
        if (count) found[index] = { count: found[index].count + count, page: n };
      });
    }
    open.forEach((mark, index) => {
      const { count, page } = found[index];
      this.placements.set(placementKey(mark), count === 1 ? page : count ? 'ambiguous' : 'missing');
    });
    this.sortMarks();
    for (const n of this.drawings.keys()) this.paint(n);
  }

  private paint(n: number): void {
    const wrap = this.wraps[n];
    const overlay = wrap.querySelector<HTMLElement>('.pdf-annotation-layer');
    const textLayer = wrap.querySelector<HTMLElement>('.pdf-viewer-text-layer');
    if (!overlay || !textLayer) return;
    renderPdfPageOverlay(wrap, textLayer, overlay, this.paintable);
    this.paintFind(n, textLayer, overlay);
    this.moved();
  }

  /** Tell everyone who placed something by a mark or a page. */
  private moved(): void {
    this.column.dispatchEvent(new CustomEvent(MARKS_PAINTED_EVENT, { bubbles: true }));
  }

  /** The place of every mark in client pixels. Marks with rectangles are known before their page is drawn. */
  placedMarks(): PlacedMark[] {
    return this.paintable.flatMap((mark) => {
      const page = mark.pdf!.rects[0]?.page ?? mark.pdf!.pageStart;
      if (!this.wraps[page]) return [];
      const lines = this.markLines(mark, page);
      return lines.length ? [{ kind: mark.kind, id: mark.id, page, lines }] : [];
    });
  }

  private markLines(mark: Mark, page: number): Box[] {
    const box = this.box(page);
    const recorded = anchoredLines(mark, page, box);
    if (recorded.length) {
      return recorded.map((line) => ({ ...line, left: line.left + box.left, top: line.top + box.top }));
    }
    return markElements(this.wraps[page], mark).map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { left, top, width, height };
    });
  }

  // ── Going somewhere ──────────────────────────────────────────────────────────────────────────

  goToPage(n: number, smooth = true): void {
    if (!this.wraps[n]) return;
    this.landing += 1;
    this.kept = n;
    this.view.reveal(this.box(n), 'start', smooth, { navigation: true });
    if (this.page !== n) {
      this.page = n;
      this.changed();
    }
  }

  /** Bring a mark or a page into view, and say what became of it. Null when another request came. */
  async focus(target: FocusTarget): Promise<FocusResult | null> {
    const token = (this.landing += 1);
    const mark = target.mark ? await this.findMark(target.mark, token) : null;
    if (token !== this.landing) return null;
    if (target.mark && !mark && this.ambiguous.some((item) => markKey(item) === markKey(target.mark!))) {
      return { outcome: 'ambiguous' };
    }
    const page = mark ? (mark.pdf!.rects[0]?.page ?? mark.pdf!.pageStart) : Math.trunc(target.page ?? 0);
    if (!page) return { outcome: 'unavailable' };
    if (page < 1 || page > this.count) return { outcome: 'no-page', page, pages: this.count };

    this.kept = page;
    // The page first: its text may be needed to find the mark.
    const landed = await this.land(page, () => (mark ? this.markLines(mark, page)[0] : undefined), token);
    if (token !== this.landing) return null;
    if (!target.mark) return { outcome: landed ? 'shown' : 'unavailable', page };
    if (!mark) return { outcome: 'unavailable', page };
    if (!this.markLines(mark, page).length) {
      void this.draw(page);
      await this.drawings.get(page)?.textLayer;
      if (token !== this.landing) return null;
      if (!this.markLines(mark, page).length) return { outcome: 'unavailable', page };
      await this.land(page, () => this.markLines(mark, page)[0], token);
      if (token !== this.landing) return null;
    }
    flash(markElements(this.wraps[page], mark));
    return { outcome: 'shown', page };
  }

  private async findMark(ref: MarkRef, token: number): Promise<Mark | null> {
    const find = () => this.paintable.find((mark) => markKey(mark) === markKey(ref)) ?? null;
    if (!find() && this.marks.some((mark) => markKey(mark) === markKey(ref))) await this.placing;
    return token === this.landing ? find() : null;
  }

  private async land(page: number, line: () => Box | undefined, token: number): Promise<boolean> {
    const landed = await land(this.view, {
      box: () => line() ?? this.box(page),
      align: () => (line() ? 'center' : 'start'),
      // Pages above it may still be measured.
      ready: () => this.long || this.pageNumbers().every((n) => n > page || this.sizes[n]),
      cancelled: () => this.stopped || token !== this.landing,
    });
    if (landed) this.follow();
    return landed;
  }

  // ── Find ─────────────────────────────────────────────────────────────────────────────────────

  /** The text of a page, read once. */
  private text(n: number): Promise<string> {
    let text = this.texts.get(n);
    if (!text) {
      text = this.doc
        .getPage(n)
        .then((page) => page.getTextContent())
        .then((content) => content.items.map((item) => ('str' in item ? item.str : '')).join(''))
        .catch(() => '');
      this.texts.set(n, text);
    }
    return text;
  }

  /** Go to the next (or previous) match. A new text is first looked up in every page. */
  async findNext(text: string, step: 1 | -1 = 1): Promise<void> {
    const query = normalizeForFind(text);
    if (!query) return this.closeFind();
    if (!this.find || this.find.busy || normalizeForFind(this.find.query) !== query) {
      const state: FindState = { query: text, busy: true, index: -1, total: 0, page: 0 };
      this.find = state;
      this.hits = [];
      this.changed();
      const hits: typeof this.hits = [];
      for (const page of this.pageNumbers()) {
        const count = countMatches(await this.text(page), query);
        if (this.stopped || this.find !== state) return;
        for (let nth = 0; nth < count; nth += 1) hits.push({ page, nth });
      }
      this.hits = hits;
      // Begin at the page that is read, not at the start of the document.
      const near = hits.findIndex((hit) => hit.page >= this.page);
      this.find = { ...state, busy: false, total: hits.length, index: (near < 0 ? 0 : near) - (step > 0 ? 1 : 0) };
    }
    const { total, index } = this.find;
    if (total) {
      const next = (index + step + total) % total;
      this.find = { ...this.find, index: next, page: this.hits[next].page };
    }
    this.changed();
    for (const n of this.drawings.keys()) this.paint(n);
    if (total) await this.showHit();
  }

  closeFind(): void {
    this.find = null;
    this.hits = [];
    this.changed();
    for (const n of this.drawings.keys()) this.paint(n);
  }

  private async showHit(): Promise<void> {
    const state = this.find;
    if (!state) return;
    const { page } = state;
    const token = (this.landing += 1);
    this.kept = page;
    void this.draw(page);
    await this.drawings.get(page)?.textLayer;
    if (token !== this.landing || this.find !== state) return;
    const box = this.wraps[page].querySelector('.pdf-find-box.current')?.getBoundingClientRect();
    this.view.reveal(box ?? this.box(page), box ? 'center' : 'start', true, { navigation: true });
  }

  private paintFind(n: number, textLayer: HTMLElement, overlay: HTMLElement): void {
    if (!this.find || this.find.busy || !this.hits.some((hit) => hit.page === n)) return;
    const hit = this.hits[this.find.index];
    const page = this.box(n);
    findMatchRanges(textLayer, normalizeForFind(this.find.query)).forEach((range, nth) => {
      for (const line of rangeLines(range, page)) {
        const box = layer(`pdf-find-box${hit?.page === n && hit.nth === nth ? ' current' : ''}`);
        box.style.left = `${line.left}px`;
        box.style.top = `${line.top}px`;
        box.style.width = `${line.width}px`;
        box.style.height = `${line.height}px`;
        overlay.append(box);
      }
    });
  }
}

function placementKey(mark: Mark): string {
  return `${markKey(mark)}:${mark.quote}`;
}

function layer(className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  return element;
}

function unscaled(page: PDFPageProxy): Size {
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height };
}

function holdsSelection(element: HTMLElement): boolean {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.containsNode(element, true));
}
