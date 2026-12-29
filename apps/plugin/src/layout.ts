import { MARKS_PAINTED_EVENT, markElements, type Box, type Mark, type PdfPages } from '@engine';
import type { ReaderMessages } from './protocol';

export type Layout = Omit<ReaderMessages['layout'], 'documentKey'>;

type Watched = {
  /** The page column of a PDF, or the text. */
  content(): HTMLElement | null;
  byHost: boolean;
  pages(): PdfPages | null;
  marks(): { marks: Mark[]; revision: number };
  report(layout: Layout): void;
};

/** Pixels to a hundredth: smaller changes are noise. */
const round = (value: number) => Math.round(value * 100) / 100;
const boxOf = ({ left, top, width, height }: Box): Box => ({
  left: round(left),
  top: round(top),
  width: round(width),
  height: round(height),
});

/** Where everything stands now, in pixels from the frame's corner. */
export function measure(root: HTMLElement, { content, byHost, pages, marks }: Watched): Layout | null {
  const element = content();
  if (!element) return null;
  const pdf = pages();
  const { marks: items, revision } = marks();
  const placed = pdf
    ? pdf.placedMarks().map(({ kind, id, page, lines }) => ({ kind, id, block: String(page), rects: lines.map(boxOf) }))
    : items.flatMap(({ kind, id }) => {
        const rects = markElements(element, { kind, id }).flatMap((mark) => Array.from(mark.getClientRects(), boxOf));
        return rects.length ? [{ kind, id, rects }] : [];
      });
  const marked = new Set(placed.map((mark) => ('block' in mark ? mark.block : '')));
  const sheets = Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-page]'));
  const column = element.getBoundingClientRect();
  // The least width that shows a whole page. The column itself is as wide as the host made the frame.
  const widest = Math.max(0, ...sheets.map((sheet) => sheet.offsetWidth));
  const border = column.width - element.clientWidth + parseFloat(getComputedStyle(element).paddingLeft || '0') * 2;
  return {
    width: byHost ? (widest ? Math.ceil(widest + border) : 0) : document.documentElement.clientWidth,
    height: byHost ? Math.ceil(root.getBoundingClientRect().height) : document.documentElement.clientHeight,
    direction: getComputedStyle(element).direction === 'rtl' ? 'rtl' : 'ltr',
    pane: boxOf(byHost || pdf ? column : root.getBoundingClientRect()),
    blocks: sheets
      .filter((sheet) => sheet.childElementCount > 0 || marked.has(sheet.dataset.page!))
      .map((sheet) => ({ id: sheet.dataset.page!, ...boxOf(sheet.getBoundingClientRect()) })),
    marks: placed,
    revision,
  };
}

export type LayoutWatch = {
  /** Report a change now. The host has to know a new height before it is asked to scroll there. */
  flush(zoom?: Layout['zoom']): void;
  stop(): void;
};

/** Report the layout when it changed, at most once per animation frame. */
export function watchLayout(root: HTMLElement, watched: Watched): LayoutWatch {
  let frame = 0;
  let last = '';
  const look = (zoom?: Layout['zoom']) => {
    frame = 0;
    const layout = measure(root, watched);
    const next = JSON.stringify(layout);
    if (!layout || (!zoom && next === last)) return;
    // The zoom travels once even when the visible blocks happen to be identical.
    last = next;
    watched.report(zoom ? { ...layout, zoom } : layout);
  };
  const schedule = () => {
    frame ||= requestAnimationFrame(() => look());
  };
  const sizes = new ResizeObserver(schedule);
  sizes.observe(root);
  sizes.observe(document.documentElement);
  root.addEventListener(MARKS_PAINTED_EVENT, schedule);
  // Scrolling does not bubble.
  document.addEventListener('scroll', schedule, true);
  schedule();
  return {
    flush(zoom) {
      cancelAnimationFrame(frame);
      look(zoom);
    },
    stop() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      root.removeEventListener(MARKS_PAINTED_EVENT, schedule);
      document.removeEventListener('scroll', schedule, true);
    },
  };
}
