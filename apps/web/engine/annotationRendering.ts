import { highlightColor } from './highlightColors';
import { setMarkIds, tooltipOf, type Mark, type MarkKind } from './marks';

// Finds saved marks in the drawn text of a container and wraps them in <mark>. Used for every kind of
// document except PDF, whose text layer is never wrapped (see pdfAnnotationOverlay.ts).

export type AnnotationRange = { start: number; end: number; marks: Mark[] };

const MARK_CLASS: Record<MarkKind, string> = {
  highlight: 'message-highlight',
  comment: 'message-comment',
  question: 'message-ask-anchor',
  // No colour: it only gives the task's card a place to stand.
  task: 'message-task-anchor',
};

function compact(content: string): { text: string; positions: number[] } {
  let text = '';
  const positions: number[] = [];
  for (let index = 0; index < content.length; index += 1) {
    if (/\s/.test(content[index])) continue;
    text += content[index];
    positions.push(index);
  }
  return { text, positions };
}

function withoutSpace(value: string): string {
  return value.replace(/\s+/g, '');
}

/** How many times a quote occurs in a text, ignoring whitespace differences. */
export function quoteOccurrences(content: string, quote: string | null | undefined): number {
  const needle = withoutSpace(quote ?? '');
  if (!needle) return 0;
  const haystack = withoutSpace(content);
  let count = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) count += 1;
  return count;
}

/**
 * Where a mark lies in the drawn text. Its offsets are trusted while they still cover the quote.
 * Otherwise the quote is searched, and used only when it occurs exactly once: a repeated sentence is
 * never drawn at a guessed place.
 */
export function locate(
  content: string,
  quote: string,
  start?: number | null,
  end?: number | null,
): [number, number] | null {
  if (start != null && end != null && start >= 0 && end > start && end <= content.length) {
    if (!quote || withoutSpace(content.slice(start, end)) === withoutSpace(quote)) return [start, end];
  }
  if (!quote || quoteOccurrences(content, quote) !== 1) return null;
  const needle = withoutSpace(quote);
  const { text, positions } = compact(content);
  const at = text.indexOf(needle);
  return [positions[at], positions[at + needle.length - 1] + 1];
}

/** Marks as text ranges. Overlapping marks merge into one range that carries them all. */
export function annotationRanges(content: string, marks: Mark[]): AnnotationRange[] {
  const found: AnnotationRange[] = [];
  for (const mark of marks) {
    const span = mark.quote ? locate(content, mark.quote, mark.start, mark.end) : null;
    if (span) found.push({ start: span[0], end: span[1], marks: [mark] });
  }
  found.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: AnnotationRange[] = [];
  for (const range of found) {
    const previous = merged[merged.length - 1];
    // Ends are exclusive: neighbouring table cells or PDF spans touch without overlapping.
    if (previous && range.start < previous.end) {
      previous.end = Math.max(previous.end, range.end);
      previous.marks.push(...range.marks);
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** The palette entry a range is drawn in: the first highlight wins, then the first coloured comment. */
export function rangeColor(marks: Mark[]): ReturnType<typeof highlightColor> | null {
  const highlight = marks.find((mark) => mark.kind === 'highlight');
  if (highlight) return highlightColor(highlight.color);
  const comment = marks.find((mark) => mark.kind === 'comment' && mark.color);
  return comment ? highlightColor(comment.color) : null;
}

/** Remove the marks of an earlier pass and give back the original text nodes. */
export function clearAnnotations(container: HTMLElement): void {
  container.querySelectorAll('mark[data-saved-mark]').forEach((mark) => {
    const parent = mark.parentElement;
    mark.replaceWith(...Array.from(mark.childNodes));
    parent?.normalize();
  });
}

/** Draw the marks into a container. Repeating it, or drawing another set, starts from clean text. */
export function applyAnnotations(container: HTMLElement, marks: Mark[]): void {
  clearAnnotations(container);
  const ranges = annotationRanges(container.textContent ?? '', marks);
  if (!ranges.length) return;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const nodes: Array<{ node: Text; start: number; end: number }> = [];
  let offset = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, start: offset, end: offset + node.data.length });
    offset += node.data.length;
  }

  // Each text node is rebuilt on its own, so a mark may run across several elements.
  for (const { node, start, end } of nodes) {
    const parts = ranges.filter((range) => range.start < end && range.end > start);
    if (!parts.length) continue;
    const text = node.data;
    const pieces: Array<Node | string> = [];
    let cursor = 0;
    for (const range of parts) {
      const from = Math.max(range.start, start) - start;
      const to = Math.min(range.end, end) - start;
      if (from > cursor) pieces.push(text.slice(cursor, from));
      const slice = text.slice(from, to);
      // Wrapped whitespace between two blocks would show as an empty line.
      pieces.push(slice.trim() ? markElement(slice, range.marks) : slice);
      cursor = to;
    }
    if (cursor < text.length) pieces.push(text.slice(cursor));
    node.replaceWith(...pieces);
  }
}

function markElement(text: string, marks: Mark[]): HTMLElement {
  const element = document.createElement('mark');
  element.className = [...new Set(marks.map((mark) => MARK_CLASS[mark.kind]))].join(' ');
  element.dataset.savedMark = '';
  element.title = tooltipOf(marks);
  const color = rangeColor(marks);
  if (color) element.style.background = color.mark;
  setMarkIds(element, marks);
  element.textContent = text;
  return element;
}
