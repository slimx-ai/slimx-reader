import { expect, it } from 'vitest';
import { selectedTextFromRange } from './selectionText';

it('copies the structure of a document, not the elements it is drawn with', () => {
  const root = document.createElement('div');
  root.innerHTML = '<h2>Bread</h2><p>Knead <b>the</b> dough.<br>Wait.</p><ul><li>Rest</li><li>Bake</li></ul><pre>  a\n  b\n</pre>';
  const range = document.createRange();
  range.selectNodeContents(root);
  expect(selectedTextFromRange(range)).toBe('Bread\n\nKnead the dough.\nWait.\n\nRest\nBake\n\n  a\n  b');
  range.selectNodeContents(root.querySelector('pre')!);
  expect(selectedTextFromRange(range)).toBe('  a\n  b\n');
});
