import type { Box, PageRect } from './marks';
import { selectPdfParagraphAt } from './pdfParagraphSelection';
import { isPdfContent, normalizePdfSelection, pdfPageCanvasOf, snapRangeToWordBoundaries } from './pdfSelection';
import { smoothSelectionRange } from './selectionSmoothing';
import { absoluteTextOffset, rawTextFromRange, selectedTextFromRange } from './selectionText';

// What the member selected, ready to be saved as a mark.

export type TextSelection = {
  quote: string;
  /** Offsets in the drawn text of the document. */
  start: number;
  end: number;
  /** PDF only. */
  page: number | null;
  rects: PageRect[];
  /** Around the selection, in client pixels. */
  box: Box;
};

/** `pages`: the selection runs over more than one PDF page, and cannot be saved. */
export type SelectionReading = { selection: TextSelection | null; reason?: 'pages' };

const NOTHING: SelectionReading = { selection: null };

function boxOf(range: Range): Box {
  const rect = range.getBoundingClientRect?.();
  return rect
    ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    : { left: 0, top: 0, width: 0, height: 0 };
}

/** Around the words only. The range itself may reach into the next page, and then covers it as a whole. */
function boxOfLines(page: HTMLElement | null, lines: PageRect[]): Box | null {
  if (!page || !lines.length) return null;
  const sheet = page.getBoundingClientRect();
  const left = Math.min(...lines.map((line) => line.x));
  const top = Math.min(...lines.map((line) => line.y));
  return {
    left: sheet.left + left * sheet.width,
    top: sheet.top + top * sheet.height,
    width: (Math.max(...lines.map((line) => line.x + line.width)) - left) * sheet.width,
    height: (Math.max(...lines.map((line) => line.y + line.height)) - top) * sheet.height,
  };
}

function select(selection: Selection, range: Range): void {
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Read the selection inside a document. A rough drag is rounded to whole words and kept in its
 * paragraph. `reflect` shows that rounding in the page; it is off for the keyboard, which moves by
 * letters on purpose.
 */
export function readSelection(root: HTMLElement, reflect: boolean): SelectionReading {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return NOTHING;
  const range = selection.getRangeAt(0).cloneRange();
  const [startsInside, endsInside] = [root.contains(range.startContainer), root.contains(range.endContainer)];
  if (!startsInside && !endsInside) return NOTHING;
  // A drag that leaves the pages of a PDF would take in every page on its way.
  if (isPdfContent(root) && !(startsInside && endsInside)) return NOTHING;
  // In a text, a drag past the edge means "up to the edge".
  if (!startsInside) range.setStart(root, 0);
  if (!endsInside) range.setEnd(root, root.childNodes.length);
  const box = boxOf(range);

  if (isPdfContent(root)) {
    const snapped = snapRangeToWordBoundaries(range);
    const read = normalizePdfSelection(root, snapped);
    if (!read) {
      const [first, last] = [pdfPageCanvasOf(snapped.startContainer), pdfPageCanvasOf(snapped.endContainer)];
      return first && last && first !== last ? { selection: null, reason: 'pages' } : NOTHING;
    }
    if (reflect && !sameRange(range, snapped)) select(selection, snapped);
    return {
      selection: {
        quote: read.quote,
        start: read.startOffset,
        end: read.endOffset,
        page: read.pageNumber,
        rects: read.rects,
        box: boxOfLines(pdfPageCanvasOf(snapped.startContainer), read.rects) ?? box,
      },
    };
  }

  const smoothed = range.cloneRange();
  if (smoothSelectionRange(smoothed, root) && reflect) select(selection, smoothed);
  const start = absoluteTextOffset(root, smoothed.startContainer, smoothed.startOffset);
  const end = absoluteTextOffset(root, smoothed.endContainer, smoothed.endOffset);
  const raw = start >= 0 && end > start ? rawTextFromRange(root, smoothed) : '';
  const quote = raw.trim();
  if (!quote) return NOTHING;
  return {
    selection: {
      quote,
      start: start + (raw.length - raw.trimStart().length),
      end: end - (raw.length - raw.trimEnd().length),
      page: null,
      rects: [],
      box,
    },
  };
}

function sameRange(a: Range, b: Range): boolean {
  return a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
}

/**
 * Report the selection when it is finished: after a drag, or after a change by keyboard. A press
 * clears the last one first, so that no toolbar stands in the way of the next drag.
 */
export function watchSelection(
  root: () => HTMLElement | null,
  report: (reading: SelectionReading) => void,
  /** Presses on the host's own toolbars, which must not clear the selection. */
  ignore: (target: Element) => boolean = () => false,
): () => void {
  let dragging = false;
  let last = JSON.stringify(NOTHING);

  const tell = (reading: SelectionReading) => {
    const next = JSON.stringify(reading);
    if (next === last) return;
    last = next;
    report(reading);
  };
  const read = (reflect: boolean) =>
    window.setTimeout(() => {
      const element = root();
      if (!dragging && element) tell(readSelection(element, reflect));
    }, 0);
  const onDown = (event: MouseEvent) => {
    if (event.button !== 0 || (event.target instanceof Element && ignore(event.target))) return;
    dragging = true;
    tell(NOTHING);
  };
  const onUp = (event: MouseEvent) => {
    if (!dragging) return;
    dragging = false;
    // The browser's triple click takes one line of a PDF; the member means the paragraph.
    const paragraph = event.detail >= 3 ? selectPdfParagraphAt(event.target as Node | null) : null;
    const selection = window.getSelection();
    if (paragraph && selection) select(selection, paragraph);
    read(true);
  };
  const onChange = () => read(false);
  const onCopy = (event: ClipboardEvent) => {
    const selection = window.getSelection();
    const element = root();
    if (!element || !selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
    const text = selectedTextFromRange(range);
    if (!text) return;
    event.preventDefault();
    event.clipboardData?.setData('text/plain', text);
  };

  document.addEventListener('mousedown', onDown);
  document.addEventListener('mouseup', onUp);
  document.addEventListener('selectionchange', onChange);
  document.addEventListener('copy', onCopy);
  return () => {
    document.removeEventListener('mousedown', onDown);
    document.removeEventListener('mouseup', onUp);
    document.removeEventListener('selectionchange', onChange);
    document.removeEventListener('copy', onCopy);
  };
}
