import { absoluteTextOffset } from "./selectionText";
import { collectSelectionRects, type NormalizedRect } from "./pdfWordCache";

// PDF-specific selection normalization. A PDF renders each page's text as a pdf.js text layer of
// absolutely-positioned spans inside `.pdf-viewer-page-canvas[data-page]`, all stacked in the
// `.pdf-viewer-page-wrap` scroll container. Two things make naive offset math dangerous here:
//
//   1. A drag often leaves the Range's END boundary on a *page / text-layer element* (not a text
//      node). Accumulating text offsets from an element boundary can sweep every following node —
//      i.e. "select the rest of the document / page".
//   2. Offsets are computed against the whole page-wrap (so toolbar chrome like "Page 1 / 5" never
//      shifts them), which means an over-swept end can reach across page boundaries.
//
// The fix is to trust what the user *visually* selected (`range.toString()`) and clamp to it: when
// the offset-derived slice is longer than the browser's own selection text, we relocate the browser
// text within the page-wrap (near the real start) and use those tight offsets. A genuine cross-page
// drag returns null so the caller can show a calm hint instead of anchoring the whole document.

// Any non-whitespace character counts as part of a word for snapping purposes.
const WORD_CHAR = /\S/;

/**
 * Grow a selection Range outward to whole-word boundaries within its start/end text nodes, so a
 * rough drag over small PDF text still selects exactly the words the reader meant (no half-words).
 * Only extends outward over word characters — never collapses or crosses node boundaries — so it is
 * safe to apply to the live selection. Idempotent: a word-aligned range is returned unchanged.
 */
export function snapRangeToWordBoundaries(range: Range): Range {
  const snapped = range.cloneRange();
  const { startContainer, endContainer } = snapped;
  if (startContainer.nodeType === Node.TEXT_NODE) {
    const text = startContainer.textContent ?? "";
    let start = snapped.startOffset;
    while (start > 0 && WORD_CHAR.test(text[start - 1] ?? "")) start -= 1;
    snapped.setStart(startContainer, start);
  }
  if (endContainer.nodeType === Node.TEXT_NODE) {
    const text = endContainer.textContent ?? "";
    let end = snapped.endOffset;
    while (end < text.length && WORD_CHAR.test(text[end] ?? "")) end += 1;
    snapped.setEnd(endContainer, end);
  }
  return snapped;
}

/** Nearest pdf.js page canvas (`.pdf-viewer-page-canvas[data-page]`) for a DOM node, or null. */
export function pdfPageCanvasOf(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  return (element?.closest(".pdf-viewer-page-canvas[data-page]") as HTMLElement | null) ?? null;
}

/** True when `content` is a PDF page-wrap offset root (vs. a markdown/answer body). */
export function isPdfContent(content: HTMLElement | null | undefined): boolean {
  return Boolean(content?.classList?.contains("pdf-viewer-page-wrap"));
}

export type PdfSelection = {
  quote: string;
  /** Offsets against the whole page-wrap visible text — backend-compatible with existing anchors. */
  startOffset: number;
  endOffset: number;
  /** Durable page-local anchor seed (1-based). */
  pageNumber: number | null;
  /**
   * Normalized (0..1) page-space rectangles of the visual selection — the durable PDF anchor
   * geometry (persisted in pdf_anchor.rects). Empty when geometry can't be measured (jsdom, or a
   * degenerate selection); the quote/offset anchor then stands alone. See pdfWordCache.ts.
   */
  rects: NormalizedRect[];
};

// Visible-text offset where a given page's text begins within the page-wrap. Summing each page's
// textContent length is exact because the viewer appends page canvases with no whitespace between
// them, so page-wrap text is just their concatenation.
function pageTextBase(pageWrap: HTMLElement, page: HTMLElement): number {
  let base = 0;
  for (const canvas of Array.from(pageWrap.querySelectorAll<HTMLElement>(".pdf-viewer-page-canvas"))) {
    if (canvas === page) return base;
    base += (canvas.textContent ?? "").length;
  }
  return -1;
}

/**
 * Normalize a Range that starts inside `pageWrap` into a safe, page-clamped `{quote,start,end}`.
 * Returns null when it can't be resolved to a single page's text (cross-page drag, or nothing
 * visually selected) — the caller must not create a whole-document anchor in that case.
 */
export function normalizePdfSelection(pageWrap: HTMLElement, range: Range): PdfSelection | null {
  const wrapText = pageWrap.textContent ?? "";
  if (!wrapText) return null;

  const rawStart = absoluteTextOffset(pageWrap, range.startContainer, range.startOffset);
  const rawEnd = absoluteTextOffset(pageWrap, range.endContainer, range.endOffset);
  if (rawStart < 0) return null;

  const startPage = pdfPageCanvasOf(range.startContainer);
  const endPage = pdfPageCanvasOf(range.endContainer);
  const pageNumber = startPage ? Number(startPage.dataset.page) || null : null;

  // What the user visually selected. pdf.js text-layer spans concatenate cleanly via Range.toString().
  const rawVisual = range.toString() ?? "";
  const visual = rawVisual.trim();

  const rawSlice = rawEnd > rawStart ? wrapText.slice(rawStart, rawEnd) : "";
  // The offset math over-swept if its slice is meaningfully longer than the browser's own selection.
  const overSwept = rawSlice.length > visual.length && rawSlice.trim() !== visual;
  const crossPage = Boolean(startPage && endPage && startPage !== endPage);

  let start = rawStart;
  let end = rawEnd;
  if (overSwept || crossPage || end <= start) {
    if (!visual) return null;
    // Relocate the visually-selected text near the real start (adjusting for leading whitespace the
    // trim removed), so the clamp can never reach into a following page.
    const expectedStart = rawStart + (rawVisual.length - rawVisual.trimStart().length);
    let index = wrapText.indexOf(visual, Math.max(0, expectedStart - 4));
    if (index < 0) index = wrapText.indexOf(visual);
    if (index < 0) return null;
    // A relocated hit that lands outside the start page means a true cross-page selection — reject.
    if (startPage) {
      const base = pageTextBase(pageWrap, startPage);
      const pageLen = (startPage.textContent ?? "").length;
      if (base >= 0 && (index < base || index + visual.length > base + pageLen)) return null;
    }
    start = index;
    end = index + visual.length;
  }

  // Trim so a saved anchor never includes a leading/trailing blank; offsets shift with the trim.
  const slice = wrapText.slice(start, end);
  start += slice.length - slice.trimStart().length;
  end -= slice.length - slice.trimEnd().length;
  const quote = wrapText.slice(start, end).trim();
  if (!quote || end <= start) return null;

  // Capture the visual selection geometry as normalized page-space rects (durable anchor). Best
  // effort: [] when unmeasurable, in which case the quote/offset anchor stands alone.
  const rects = collectSelectionRects(range);

  return { quote, startOffset: start, endOffset: end, pageNumber, rects };
}
