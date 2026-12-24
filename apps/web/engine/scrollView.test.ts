import { expect, it } from 'vitest';
import { revealDelta } from './scrollView';

const band = { top: 100, bottom: 500 };

it.each([
  ['a box below comes to the middle', { top: 900, height: 40 }, 'center', 620],
  ['a box taller than the view shows its start', { top: 900, height: 600 }, 'center', 800],
  ['a box above comes to the top', { top: 20, height: 40 }, 'nearest', -80],
  ['a box below moves only as far as needed', { top: 480, height: 40 }, 'nearest', 20],
  ['a visible box stays where it is', { top: 300, height: 40 }, 'nearest', 0],
] as const)('%s', (_name, box, align, delta) => {
  expect(revealDelta(box, band, align)).toBe(delta);
});
