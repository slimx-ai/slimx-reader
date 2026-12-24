import type { Mark, MarkKind, MarkRef, TextSelection } from '../engine';
import type { Annotation, AnnotationCreate, AnnotationType } from './types';

// Between the library's annotations and the engine's marks.

const KIND: Record<AnnotationType, MarkKind> = {
  highlight: 'highlight',
  ai_note: 'highlight',
  comment: 'comment',
  ask_anchor: 'question',
};

export function markRef(annotation: Annotation): MarkRef {
  return { kind: KIND[annotation.type], id: annotation.id };
}

export function toMark(annotation: Annotation): Mark {
  const rects = annotation.pdf_anchor?.rects ?? [];
  const page = annotation.page ?? rects[0]?.page;
  return {
    ...markRef(annotation),
    quote: annotation.quote,
    start: annotation.start_offset,
    end: annotation.end_offset,
    pdf: page ? { pageStart: page, pageEnd: page, rects } : null,
    color: annotation.color,
    tooltip: annotation.body
      ? annotation.type === 'ask_anchor'
        ? `Ask: ${annotation.body}`
        : annotation.body
      : undefined,
  };
}

/** Where a selection was made, as it is saved: rectangles for a PDF, offsets for a text. */
export function anchorOf(
  selection: TextSelection,
): Pick<AnnotationCreate, 'start_offset' | 'end_offset' | 'page' | 'pdf_anchor'> {
  if (selection.page) {
    const { page, rects } = selection;
    return { page, pdf_anchor: rects.length ? { rects } : null, start_offset: null, end_offset: null };
  }
  return { page: null, pdf_anchor: null, start_offset: selection.start, end_offset: selection.end };
}
