import { expect, it, vi } from 'vitest';
import { watchLayout, type Layout } from '../src/layout';

it('reports a zoom once even if the drawn blocks have not changed', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const root = document.createElement('div'), column = document.createElement('div');
  column.innerHTML = '<div data-page="1"><canvas></canvas></div><div data-page="2"></div>';
  root.append(column);
  const sent: Layout[] = [];
  const watcher = watchLayout(root, {
    content: () => column, pages: () => null, byHost: true,
    marks: () => ({ marks: [], revision: 1 }), report: (layout) => sent.push(layout),
  });
  try {
    const zoom: Layout['zoom'] = { zoomId: 1, sheets: [[0, 100, 0, 150], [108, 200, 158, 300]] };
    watcher.flush();
    watcher.flush(zoom);
    watcher.flush();
    expect(sent).toHaveLength(2);
    expect(sent[0]).not.toHaveProperty('zoom');
    expect(sent[1].zoom).toEqual(zoom);
    expect(sent[1].blocks.map(({ id }) => id)).toEqual(['1']);
  } finally {
    watcher.stop();
    vi.unstubAllGlobals();
  }
});
