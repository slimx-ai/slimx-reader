import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HostScroll } from '../src/hostScroll';

const ask = vi.fn();
let scroll: HostScroll;
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockClear();
  document.body.innerHTML = '<p>Some words to select</p>';
  scroll = new HostScroll(ask);
  scroll.moved(100, 600);
  stop = scroll.followDrag();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

const drag = (clientY: number, buttons = 1) => {
  window.getSelection()!.selectAllChildren(document.querySelector('p')!);
  document.dispatchEvent(new MouseEvent('mousemove', { clientY, buttons, bubbles: true }));
};

it('asks for nothing that is visible already', () => {
  scroll.reveal({ top: 200, height: 20 }, 'nearest', false);
  expect(ask).not.toHaveBeenCalled();
});

it.each([
  ['below', 695, 700],
  ['above', 105, 100],
])('goes on %s while a selection is dragged to the edge, and stops with it', (_, y, edge) => {
  drag(y);
  vi.advanceTimersByTime(200);
  expect(ask.mock.calls.length).toBeGreaterThan(1);
  const { top, block } = ask.mock.calls[0][0];
  expect(block).toBe('nearest');
  expect(y > 400 ? top > edge : top < edge).toBe(true);
  document.dispatchEvent(new MouseEvent('mouseup'));
  ask.mockClear();
  vi.advanceTimersByTime(500);
  expect(ask).not.toHaveBeenCalled();
});

it('stays while the pointer is in the middle, or moves without a drag', () => {
  drag(400);
  drag(695, 0);
  vi.advanceTimersByTime(500);
  expect(ask).not.toHaveBeenCalled();
});

it('keeps the cause on its own reveal even when the coordinates repeat', () => {
  const box = { top: 200, height: 600 };
  const zoom = { zoomId: 3, sheets: [] };
  scroll.reveal(box, 'start', false, zoom);
  scroll.reveal(box, 'start', false);
  scroll.reveal(box, 'start', false, { navigation: true });
  const base = { ...box, block: 'start', smooth: false };
  expect(ask.mock.calls.map(([packet]) => packet)).toEqual([{ ...base, zoomId: 3 }, base, { ...base, navigation: true }]);
  expect(ask.mock.calls.map(([, layout]) => layout)).toEqual([zoom, undefined, undefined]);
  scroll.turn(1);
  expect(ask).toHaveBeenLastCalledWith(expect.objectContaining({ navigation: true }));
});
