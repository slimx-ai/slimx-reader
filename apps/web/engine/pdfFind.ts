import { rangeAt } from './pdfAnnotationOverlay';

// Find in a PDF. Case and whitespace are ignored: pdf.js splits a line into pieces at places that
// have nothing to do with words, in its text and in its text layer alike.

export function normalizeForFind(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/** `query` must be normalized. */
export function countMatches(text: string, query: string): number {
  if (!query) return 0;
  return normalizeForFind(text).split(query).length - 1;
}

/** Every match in a drawn text layer, in reading order. `query` must be normalized. */
export function findMatchRanges(container: HTMLElement, query: string): Range[] {
  if (!query) return [];
  const text = container.textContent ?? '';
  let normalized = '';
  const positions: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const piece = normalizeForFind(text[index]);
    normalized += piece;
    // A letter can become two in lower case; each keeps the place it came from.
    for (let i = 0; i < piece.length; i += 1) positions.push(index);
  }
  const ranges: Range[] = [];
  for (let at = normalized.indexOf(query); at >= 0; at = normalized.indexOf(query, at + query.length)) {
    const range = rangeAt(container, positions[at], positions[at + query.length - 1] + 1);
    if (range) ranges.push(range);
  }
  return ranges;
}
