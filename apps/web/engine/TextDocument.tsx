'use client';

import { useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react';
import { applyAnnotations } from './annotationRendering';
import type { DocumentLink } from './markdownLinks';
import { MARKS_PAINTED_EVENT, type Mark } from './marks';
import {
  anchorTarget,
  drawFigures,
  hasFigures,
  linkAt,
  loadImages,
  pressImageButton,
  structure,
  type TextKind,
  type TextOptions,
} from './textDocument';

const CLASS: Record<TextKind, string> = {
  markdown: 'markdown-body',
  html: 'reader-html',
  csv: 'reader-csv',
  text: 'reader-text',
};

/** Markdown, plain text, HTML or CSV with its saved marks. `options` must be a stable object. */
export function TextDocument({
  kind,
  text,
  marks,
  options,
  onLink,
  onAnchor,
  onDrawn,
}: {
  kind: TextKind;
  text: string;
  marks: Mark[];
  options: TextOptions;
  /** A link that leaves this document. Without it the browser follows the link. */
  onLink?: (link: DocumentLink) => void;
  /** Bring a heading into view. Without it the page scrolls itself. */
  onAnchor?: (target: HTMLElement) => void;
  /** The text is final, and marks have their place. */
  onDrawn?: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const addresses = useRef<string[]>([]);
  const drawn = useRef(false);
  const latest = useRef({ marks, onDrawn });
  latest.current = { marks, onDrawn };

  const painted = () => ref.current?.dispatchEvent(new CustomEvent(MARKS_PAINTED_EVENT, { bubbles: true }));

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    let active = true;
    drawn.current = false;
    root.replaceChildren(structure(kind, text, options));
    addresses.current = loadImages(root, options.images, painted);

    // Marks come last: code colours, math and diagrams all rebuild the text they stand in.
    const finish = () => {
      if (!active) return;
      drawn.current = true;
      applyAnnotations(root, latest.current.marks);
      painted();
      latest.current.onDrawn?.();
    };
    if (kind === 'markdown' && hasFigures(root, options)) {
      painted();
      drawFigures(root, options, () => active)
        .catch((error) => console.warn('Reader: a figure could not be drawn.', error))
        .then(finish);
    } else {
      finish();
    }
    return () => {
      active = false;
      addresses.current.forEach((address) => URL.revokeObjectURL(address));
    };
  }, [kind, text, options]);

  useEffect(() => {
    if (!drawn.current || !ref.current) return;
    applyAnnotations(ref.current, marks);
    painted();
  }, [marks]);

  const onClick = (event: MouseEvent) => {
    const root = ref.current;
    if (!root) return;
    const image = pressImageButton(event.target, options.images, addresses.current, painted);
    if (image) onLink?.({ kind: 'external', href: image.open, path: '', hash: '' });
    const link = linkAt(event.target);
    if (!link) return;
    if (link.kind === 'anchor') {
      event.preventDefault();
      const target = anchorTarget(root, link.hash);
      if (target && onAnchor) onAnchor(target);
      else target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (onLink) {
      event.preventDefault();
      onLink(link);
    }
  };

  return <div ref={ref} className={CLASS[kind]} dir="auto" data-reader-text="" onClick={onClick} onAuxClick={onClick} />;
}
