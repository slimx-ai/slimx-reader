import type { Box } from './marks';

// Who scrolls a document. In a page of its own the document's column scrolls. Inside a conversation
// the frame is as tall as the document and the conversation scrolls; the host then says which part is
// visible, and is asked to move it. Everything that depends on scrolling goes through this.

export type Band = { top: number; bottom: number };
export type Align = 'start' | 'center' | 'nearest';

export interface ScrollView {
  /** The visible part, in client pixels. */
  band(): Band;
  /** Move so that a box (in client pixels) is visible. */
  reveal(
    box: Pick<Box, 'top' | 'height'>,
    align: Align,
    smooth: boolean,
    cause?: { zoomId: number; sheets: [number, number, number, number][] } | { navigation: true },
  ): void;
  subscribe(listener: () => void): () => void;
  /** How long a move may take to show, before it is asked for again. */
  readonly settleMs: number;
}

/** How far to scroll so that a box stands where it should. */
export function revealDelta(box: Pick<Box, 'top' | 'height'>, band: Band, align: Align): number {
  const height = band.bottom - band.top;
  const bottom = box.top + box.height;
  if (align === 'nearest') {
    if (box.top < band.top) return box.top - band.top;
    return bottom > band.bottom ? bottom - band.bottom : 0;
  }
  if (align === 'center' && box.height < height) return box.top - band.top - (height - box.height) / 2;
  return box.top - band.top;
}

export function elementScrollView(element: HTMLElement): ScrollView {
  const band = () => {
    const top = element.getBoundingClientRect().top + element.clientTop;
    return { top, bottom: top + element.clientHeight };
  };
  return {
    settleMs: 0,
    band,
    reveal(box, align, smooth) {
      const top = element.scrollTop + revealDelta(box, band(), align);
      if (typeof element.scrollTo === 'function') element.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
      else element.scrollTop = top;
    },
    subscribe(listener) {
      element.addEventListener('scroll', listener, { passive: true });
      const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(listener);
      resize?.observe(element);
      return () => {
        element.removeEventListener('scroll', listener);
        resize?.disconnect();
      };
    },
  };
}

const LANDING_LIMIT_MS = 10_000;

/**
 * Reveal a box and wait until it stands still in view. Something above it may still change its size,
 * and a host may need a moment to scroll, so the move is repeated until it holds.
 */
export function land(
  view: ScrollView,
  target: { box(): Box; align(): Align; ready?(): boolean; cancelled(): boolean },
): Promise<boolean> {
  const began = performance.now();
  let asked = -Infinity;
  let still = 0;
  return new Promise((resolve) => {
    const step = () => {
      if (target.cancelled()) return resolve(false);
      const now = performance.now();
      if (target.ready?.() ?? true) {
        const box = target.box();
        const band = view.band();
        const seen = Math.min(box.top + box.height, band.bottom) - Math.max(box.top, band.top);
        const needed = Math.min(80, box.height, band.bottom - band.top);
        if (asked > 0 && needed > 0 && seen >= needed - 1) {
          still += 1;
          if (still === 2) return resolve(true);
        } else {
          still = 0;
          if (now - asked >= view.settleMs) {
            asked = now;
            view.reveal(box, target.align(), false);
          }
        }
      }
      if (now - began > LANDING_LIMIT_MS) return resolve(false);
      requestAnimationFrame(step);
    };
    step();
  });
}
