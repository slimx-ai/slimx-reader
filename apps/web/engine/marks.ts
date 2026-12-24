// The one shape of a saved mark. Hosts convert their own rows to it; the engine only draws them.

export type MarkKind = 'highlight' | 'comment' | 'question' | 'task';

/** A rectangle on a page: `page` counts from 1, the rest is a 0..1 share of the page. */
export type PageRect = { page: number; x: number; y: number; width: number; height: number };

/** A rectangle in CSS pixels. */
export type Box = { left: number; top: number; width: number; height: number };

export type MarkRef = { kind: MarkKind; id: string };

export type Mark = MarkRef & {
  quote: string;
  /** Offsets in the drawn text. Trusted only while they still cover the quote. */
  start?: number | null;
  end?: number | null;
  /** Where the mark was made in a PDF. Without it, the quote must occur exactly once. */
  pdf?: { pageStart: number; pageEnd: number; rects: PageRect[] } | null;
  /** Palette key. A highlight without one is yellow; a comment without one keeps its own colour. */
  color?: string | null;
  tooltip?: string;
};

export const MARK_ATTRIBUTE: Record<MarkKind, string> = {
  highlight: 'data-highlight-ids',
  comment: 'data-note-ids',
  question: 'data-branch-ids',
  task: 'data-task-ids',
};
export const MARK_KINDS = Object.keys(MARK_ATTRIBUTE) as MarkKind[];

/** Fired (and bubbles) after marks were drawn or moved. */
export const MARKS_PAINTED_EVENT = 'pdf-annotations-painted';

const ANY_MARK = MARK_KINDS.map((kind) => `[${MARK_ATTRIBUTE[kind]}]`).join(',');

export function markKey(mark: MarkRef): string {
  return `${mark.kind}:${mark.id}`;
}

/** Write the ids of the marks on one drawn element, one attribute per kind, separated by spaces. */
export function setMarkIds(element: Element, marks: MarkRef[]): void {
  for (const kind of MARK_KINDS) {
    const ids = new Set(marks.filter((mark) => mark.kind === kind).map((mark) => mark.id));
    if (ids.size) element.setAttribute(MARK_ATTRIBUTE[kind], [...ids].join(' '));
  }
}

export function marksOf(element: Element): MarkRef[] {
  return MARK_KINDS.flatMap((kind) =>
    (element.getAttribute(MARK_ATTRIBUTE[kind]) ?? '')
      .split(' ')
      .filter(Boolean)
      .map((id) => ({ kind, id })),
  );
}

/** Every drawn element of one mark, in document order. */
export function markElements(root: ParentNode, mark: MarkRef): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${MARK_ATTRIBUTE[mark.kind]}]`)).filter(
    (element) => marksOf(element).some((other) => other.kind === mark.kind && other.id === mark.id),
  );
}

/**
 * The marks under a point. PDF rectangles let the pointer through, so that a drag selects the text
 * below them; a click is therefore tested against their geometry.
 */
export function marksAt(root: ParentNode, x: number, y: number): { marks: MarkRef[]; box: Box | null } {
  const marks = new Map<string, MarkRef>();
  let box: Box | null = null;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>(ANY_MARK))) {
    const hit = Array.from(element.getClientRects()).find(
      (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
    );
    if (!hit) continue;
    box ??= { left: hit.left, top: hit.top, width: hit.width, height: hit.height };
    for (const mark of marksOf(element)) marks.set(markKey(mark), mark);
  }
  return { marks: [...marks.values()], box };
}

const FLASH_MS = 1200;

/** Point out a mark that was just gone to. */
export function flash(elements: HTMLElement[]): void {
  elements.forEach((element) => element.classList.add('mark-flash'));
  setTimeout(() => elements.forEach((element) => element.classList.remove('mark-flash')), FLASH_MS);
}

const TOOLTIP_ORDER: MarkKind[] = ['comment', 'question', 'task', 'highlight'];

export function tooltipOf(marks: Mark[]): string {
  const lines = TOOLTIP_ORDER.flatMap((kind) =>
    marks.filter((mark) => mark.kind === kind && mark.tooltip).map((mark) => mark.tooltip as string),
  );
  return [...new Set(lines)].join('\n') || 'Saved highlight';
}
