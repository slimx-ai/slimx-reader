// Triple-click paragraph selection for pdf.js text layers.
//
// A pdf.js text layer has no block structure — every span is one absolutely-positioned line
// fragment — so the browser's native triple-click selects a single line, which reads as broken.
// This reconstructs the *visual* paragraph from the layer's geometry: spans are grouped into
// lines by their top edge, restricted to the clicked line's column (horizontal overlap, so
// two-column PDFs don't bleed across), and the paragraph extends up/down while the whitespace
// between consecutive lines stays near the column's median line gap — a paragraph break shows
// up as a clearly larger gap.

const LINE_TOP_TOLERANCE = 3; // px: spans whose tops differ less belong to one visual row
const SEGMENT_SPLIT_GAP = 24; // px: a horizontal jump this large inside a row = a column gutter
const COLUMN_OVERLAP_RATIO = 0.4; // min horizontal overlap with the clicked segment to share a column
const PARAGRAPH_GAP_FACTOR = 1.6; // a line gap this much larger than the median = paragraph break
const MIN_GAP_PX = 4; // floor so dense, zero-gap layouts still tolerate sub-pixel jitter

// One column's slice of a visual text row (a two-column page has two segments per row).
type Segment = { top: number; bottom: number; left: number; right: number; spans: HTMLElement[] };

function buildSegments(layer: HTMLElement): Segment[] {
  const entries = Array.from(layer.querySelectorAll<HTMLElement>('span'))
    .filter((span) => (span.textContent ?? '').trim().length > 0)
    .map((span) => ({ span, rect: span.getBoundingClientRect() }));
  entries.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

  // Group into visual rows by top edge (same-top spans across BOTH columns land in one row)…
  const rows: Array<{ top: number; entries: typeof entries }> = [];
  for (const entry of entries) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(entry.rect.top - row.top) <= LINE_TOP_TOLERANCE) row.entries.push(entry);
    else rows.push({ top: entry.rect.top, entries: [entry] });
  }

  // …then split each row into column segments where the horizontal gap between consecutive
  // spans is a gutter, not a word space (pdf.js fragments a line into several adjacent spans).
  const segments: Segment[] = [];
  for (const row of rows) {
    row.entries.sort((a, b) => a.rect.left - b.rect.left);
    let current: Segment | null = null;
    for (const { span, rect } of row.entries) {
      if (current && rect.left - current.right <= SEGMENT_SPLIT_GAP) {
        current.spans.push(span);
        current.right = Math.max(current.right, rect.right);
        current.bottom = Math.max(current.bottom, rect.bottom);
        current.top = Math.min(current.top, rect.top);
      } else {
        current = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, spans: [span] };
        segments.push(current);
      }
    }
  }
  return segments;
}

function overlapRatio(a: Segment, b: Segment): number {
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const smaller = Math.min(a.right - a.left, b.right - b.left);
  return smaller <= 0 ? 0 : overlap / smaller;
}

// Whitespace between segment i-1 and segment i in a top-sorted column (clamped: rotated or
// overlapping glyphs can produce negative raw gaps).
function gapBefore(column: Segment[], index: number): number {
  return Math.max(0, column[index].top - column[index - 1].bottom);
}

function firstTextNode(el: HTMLElement): Text | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  return walker.nextNode() as Text | null;
}

function lastTextNode(el: HTMLElement): Text | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let node = walker.nextNode() as Text | null;
  while (node) {
    last = node;
    node = walker.nextNode() as Text | null;
  }
  return last;
}

/**
 * Build a Range covering the visual paragraph around `target` (a node inside a pdf.js text-layer
 * span), or null when the click wasn't on PDF text. The caller applies it to the live selection.
 */
export function selectPdfParagraphAt(target: Node | null): Range | null {
  if (!target) return null;
  const element = target.nodeType === Node.ELEMENT_NODE ? (target as HTMLElement) : target.parentElement;
  const clickedSpan = element?.closest('.pdf-viewer-text-layer span') as HTMLElement | null;
  const layer = clickedSpan?.closest('.pdf-viewer-text-layer') as HTMLElement | null;
  if (!clickedSpan || !layer) return null;

  const segments = buildSegments(layer);
  const clicked = segments.find((segment) => segment.spans.includes(clickedSpan));
  if (!clicked) return null;

  const column = segments
    .filter((segment) => segment === clicked || overlapRatio(segment, clicked) >= COLUMN_OVERLAP_RATIO)
    .sort((a, b) => a.top - b.top);
  const index = column.indexOf(clicked);
  if (index < 0) return null;

  // The within-paragraph line gap baseline: the column's median gap, clamped by the clicked
  // line's own height — with few lines the median is polluted by paragraph gaps themselves
  // (normal leading puts the whitespace gap well under one line height).
  const gaps: number[] = [];
  for (let i = 1; i < column.length; i += 1) gaps.push(gapBefore(column, i));
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const lineHeight = Math.max(1, clicked.bottom - clicked.top);
  const base = Math.min(median || Number.POSITIVE_INFINITY, lineHeight * 0.9);
  const limit = Math.max(MIN_GAP_PX, base) * PARAGRAPH_GAP_FACTOR;

  let first = index;
  while (first > 0 && gapBefore(column, first) <= limit) first -= 1;
  let last = index;
  while (last < column.length - 1 && gapBefore(column, last + 1) <= limit) last += 1;

  // A single Range covers everything BETWEEN its boundaries in document order, so the paragraph
  // is selectable only when its spans are contiguous in the DOM. pdf.js emits the content stream
  // (usually column by column), so this holds on real pages; if a foreign span is interleaved,
  // decline and keep the browser's native triple-click behavior.
  const members = new Set(column.slice(first, last + 1).flatMap((segment) => segment.spans));
  const layerSpans = Array.from(layer.querySelectorAll<HTMLElement>('span'))
    .filter((span) => (span.textContent ?? '').trim().length > 0);
  const indices = layerSpans
    .map((span, domIndex) => ({ span, domIndex }))
    .filter((entry) => members.has(entry.span));
  if (!indices.length) return null;
  const firstDom = indices[0].domIndex;
  const lastDom = indices[indices.length - 1].domIndex;
  for (let i = firstDom; i <= lastDom; i += 1) {
    if (!members.has(layerSpans[i])) return null;
  }

  const startNode = firstTextNode(layerSpans[firstDom]);
  const endNode = lastTextNode(layerSpans[lastDom]);
  if (!startNode || !endNode) return null;
  try {
    const range = document.createRange();
    range.setStart(startNode, 0);
    range.setEnd(endNode, (endNode.textContent ?? '').length);
    return range;
  } catch {
    return null;
  }
}
