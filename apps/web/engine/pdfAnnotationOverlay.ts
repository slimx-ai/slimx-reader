import { annotationRanges, rangeColor } from './annotationRendering';
import { setMarkIds, tooltipOf, type Box, type Mark, type MarkKind } from './marks';
import { denormalizeRect, mergeRectsIntoLines } from './pdfWordCache';

// Saved marks on a PDF page are rectangles in a layer of their own, between the page image and the
// pdf.js text layer. The text layer is what the reader selects in, so it is never wrapped or split.
//
//   1. A mark with rectangles for this page is drawn from them, at any zoom, without reading text.
//   2. A mark without them is searched by its quote, on the page it was made on.

const BOX_CLASS: Record<MarkKind, string> = {
  highlight: 'pdf-annotation-highlight',
  comment: 'pdf-annotation-comment',
  question: 'pdf-annotation-ask',
  task: 'pdf-annotation-task',
};

/** The range of `[start, end)` in a container's drawn text. */
export function rangeAt(root: HTMLElement, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const next = offset + node.data.length;
    if (!started && start < next) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

/** A range as clean lines, in pixels from the page's corner. */
export function rangeLines(range: Range, page: DOMRect): Box[] {
  const rects = Array.from(range.getClientRects?.() ?? []).map((rect) => ({
    left: rect.left - page.left,
    top: rect.top - page.top,
    width: rect.width,
    height: rect.height,
  }));
  return mergeRectsIntoLines(rects).filter((rect) => rect.width > 0 && rect.height > 0);
}

/** The recorded lines of a mark on one page, in pixels of the given page size. */
export function anchoredLines(mark: Mark, page: number, size: { width: number; height: number }): Box[] {
  const rects = (mark.pdf?.rects ?? []).filter((rect) => rect.page === page);
  // Named one by one: a DOMRect has its numbers on its prototype, where a spread does not see them.
  const box = { left: 0, top: 0, width: size.width, height: size.height };
  return mergeRectsIntoLines(rects.map((rect) => denormalizeRect(rect, box)))
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

// A mark keeps to the pages it was made on. Otherwise a sentence that recurs would be marked on
// every page that contains it.
function mayQuoteOn(mark: Mark, page: number): boolean {
  if (!mark.pdf) return true;
  if (mark.pdf.rects.some((rect) => rect.page === page)) return false;
  return page >= mark.pdf.pageStart && page <= Math.max(mark.pdf.pageStart, mark.pdf.pageEnd);
}

/** Draw the marks of one page. Repeating it replaces what was there. */
export function renderPdfPageOverlay(
  page: HTMLElement,
  textLayer: HTMLElement,
  overlay: HTMLElement,
  marks: Mark[],
): void {
  overlay.replaceChildren();
  const number = Number(page.dataset.page) || 0;
  const pageBox = page.getBoundingClientRect();
  const draw = (lines: Box[], drawn: Mark[]) => {
    for (const line of lines) overlay.append(markBox(line, drawn));
  };

  for (const mark of marks) draw(anchoredLines(mark, number, pageBox), [mark]);

  const searched = marks.filter((mark) => mayQuoteOn(mark, number));
  const content = searched.length ? textLayer.textContent ?? '' : '';
  if (!content) return;
  for (const found of annotationRanges(content, searched)) {
    const range = rangeAt(textLayer, found.start, found.end);
    if (range) draw(rangeLines(range, pageBox), found.marks);
  }
}

function markBox(line: Box, marks: Mark[]): HTMLElement {
  const box = document.createElement('div');
  box.className = ['pdf-annotation', ...new Set(marks.map((mark) => BOX_CLASS[mark.kind]))].join(' ');
  // Set here as well as in the styles: a drag that starts on a mark must reach the text below.
  box.style.pointerEvents = 'none';
  box.style.left = `${line.left}px`;
  box.style.top = `${line.top}px`;
  box.style.width = `${line.width}px`;
  box.style.height = `${line.height}px`;
  const color = rangeColor(marks);
  if (color) box.style.background = color.pdf;
  box.title = tooltipOf(marks);
  setMarkIds(box, marks);
  return box;
}
