import { describe, expect, it } from 'vitest';
import { applyAnnotations, clearAnnotations, locate } from './annotationRendering';
import { marksOf, type Mark } from './marks';

const TEXT = 'Knead the dough. Wait. Knead the dough again.';
const mark = (id: string, quote: string, more: Partial<Mark> = {}): Mark => ({ id, kind: 'highlight', quote, ...more });

describe('a saved passage', () => {
  it('is where its offsets say, as long as they still cover the quote', () => {
    expect(locate(TEXT, 'Knead the dough', 23, 38)).toEqual([23, 38]);
  });

  it('is found by its words when the text before it has changed', () => {
    expect(locate(`New. ${TEXT}`, 'Wait.', 17, 22)).toEqual([22, 27]);
    expect(locate('Wait\n   for  it.', 'Wait for it.')).toEqual([0, 16]);
  });

  it.each([
    ['its words occur twice and its offsets no longer fit', 'Knead the dough', 3, 18],
    ['its words occur twice and it has no offsets', 'Knead the dough', null, null],
    ['its words are gone', 'Bake the bread', 0, 14],
    ['it has no words and no offsets', '', null, null],
  ])('has no place when %s', (_reason, quote, start, end) => {
    expect(locate(TEXT, quote, start, end)).toBeNull();
  });
});

describe('drawing marks into a text', () => {
  const drawn = (html: string, marks: Mark[]) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    applyAnnotations(root, marks);
    return root;
  };
  const words = (root: HTMLElement) => [...root.querySelectorAll('mark')].map((element) => element.textContent);

  it('runs across elements without changing the text', () => {
    const root = drawn('<p>Knead <b>the</b> dough.</p>', [mark('1', 'Knead the dough')]);
    expect(words(root).join('')).toBe('Knead the dough');
    expect(root.textContent).toBe('Knead the dough.');
  });

  it('keeps every mark of an overlap', () => {
    const root = drawn('<p>Knead the dough.</p>', [mark('1', 'Knead the'), mark('2', 'the dough', { kind: 'comment' })]);
    expect([...root.querySelectorAll('mark')].flatMap(marksOf)).toEqual([
      { kind: 'highlight', id: '1' },
      { kind: 'comment', id: '2' },
    ]);
  });

  it('keeps marks apart that only touch', () => {
    expect(words(drawn('<p>Kneadthe</p>', [mark('1', 'Knead'), mark('2', 'the')]))).toEqual(['Knead', 'the']);
  });

  it('starts from clean text every time, and can be undone', () => {
    const html = '<p>Knead <b>the</b> dough.</p>';
    const root = drawn(html, [mark('1', 'Knead the dough')]);
    applyAnnotations(root, [mark('2', 'dough')]);
    expect(words(root)).toEqual(['dough']);
    clearAnnotations(root);
    expect(root.innerHTML).toBe(html);
  });

  it('treats what a mark says as text, not as markup', () => {
    const root = drawn('<p>Knead.</p>', [mark('1', 'Knead', { tooltip: '"><img src=x onerror=alert(1)>' })]);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('mark')!.title).toContain('<img');
  });
});
