import { revealDelta, type Align, type Band, type Box, type ScrollView } from '@engine';

type Reveal = { top: number; height: number; block: Align; smooth: boolean };

const EDGE_PX = 28;
const EDGE_STEP_PX = 60;
const EDGE_EVERY_MS = 80;

/**
 * Scrolling when the page around the frame does it. The frame is as tall as the document and never
 * scrolls itself: the host says which part is visible, and is asked to move.
 */
export class HostScroll implements ScrollView {
  readonly settleMs = 250;
  private visible: Band = { top: 0, bottom: 800 };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly ask: (reveal: Reveal) => void) {}

  band(): Band {
    return this.visible;
  }

  moved(top: number, height: number): void {
    this.visible = { top, bottom: top + Math.max(0, height) };
    const style = document.documentElement.style;
    style.setProperty('--reader-band-top', `${Math.max(0, top)}px`);
    style.setProperty('--reader-band-height', `${Math.max(0, height)}px`);
    this.listeners.forEach((listener) => listener());
  }

  reveal(box: Pick<Box, 'top' | 'height'>, align: Align, smooth: boolean): void {
    if (align === 'nearest' && revealDelta(box, this.visible, align) === 0) return;
    this.ask({ top: box.top, height: box.height, block: align, smooth });
  }

  /** One screen on or back. The browser passes every scrolling key to the page around but the space bar. */
  turn(step: 1 | -1): void {
    const height = this.visible.bottom - this.visible.top;
    this.ask({ top: this.visible.top + step * height * 0.875, height, block: 'start', smooth: true });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * The browser scrolls when a selection is dragged past the edge of a page, but it does not know
   * where the visible part of this frame ends. So the frame asks for the next lines itself.
   */
  followDrag(): () => void {
    let y = 0;
    let timer = 0;
    const step = () => {
      const { top, bottom } = this.visible;
      if (y < top + EDGE_PX) this.reveal({ top: Math.max(0, top - EDGE_STEP_PX), height: 1 }, 'nearest', false);
      else if (y > bottom - EDGE_PX) this.reveal({ top: bottom + EDGE_STEP_PX, height: 1 }, 'nearest', false);
    };
    const stop = () => {
      window.clearInterval(timer);
      timer = 0;
    };
    const onMove = (event: MouseEvent) => {
      y = event.clientY;
      const dragging = event.buttons === 1 && !window.getSelection()?.isCollapsed;
      if (dragging && !timer) timer = window.setInterval(step, EDGE_EVERY_MS);
      else if (!dragging) stop();
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', stop);
    return () => {
      stop();
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', stop);
    };
  }
}
