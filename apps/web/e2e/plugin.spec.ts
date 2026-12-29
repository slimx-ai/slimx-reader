import { pdf, type Line } from './support/pdf';
import { expect, test, type PluginHost } from './support/plugin';
import { covered } from './support/reader';

const PASSAGE = 'heats the bread';
const BREAD = pdf([['The oven heats the bread slowly.', 'Let it rest for ten minutes.'], ['The oven heats the bread again.']]);
const LONG = pdf(Array.from({ length: 40 }, (_, i) => [`This is sheet ${i + 1} of the manual.`]), { padding: 100_000 });
/** Sixteen by sixteen red points, saved as JPEG 2000. */
const RED = '0000000c6a5020200d0a870a00000014667479706a703220000000006a7032200000002d6a703268000000166968647200000010000000100003070700000000000f636f6c7201000000000010000000d86a703263ff4fff51002f000000000010000000100000000000000000000000100000001000000000000000000003070101070101070101ff52000c00000001000004040001ff5c00044040ff640025000143726561746564206279204f70656e4a5045472076657273696f6e20322e352e34ff90000a0000000000600001ff93cfb46414005caff4c7b0370000000061212fdac4400000c2425fff7fcfb460115054afdf484a7f80000000018484bf68f000000309097fcfb460115054afdf484a7f80000000018484bf68f000000309097fffd9';

/** A mark as a host stores it, from what the Reader reported about a selection. */
const saved = (selection: Record<string, any>, id = 'm1', kind = 'highlight') => ({
  id, kind, quote: selection.quote, start: selection.start, end: selection.end, color: 'yellow',
  pdf: { pageStart: selection.page, pageEnd: selection.page, rects: selection.rects },
});
const selection = async (host: PluginHost) => {
  await expect.poll(async () => (await host.last('selection'))?.quote).toBeTruthy();
  return (await host.last('selection'))!;
};

test.describe('the locked frame', () => {
  test('reads nothing of the page around it and reaches no address', async ({ page, host }) => {
    await host.connect();
    const frame = page.frames()[1];
    expect(await frame.evaluate(async (address) => {
      const attempt = async (what: () => unknown) => {
        try { return `got ${await what()}`; } catch { return 'refused'; }
      };
      return Promise.all([
        attempt(() => document.cookie),
        attempt(() => localStorage.length),
        attempt(() => parent.document.title),
        attempt(() => fetch(address).then((answer) => answer.status)),
      ]);
    }, page.url())).toEqual(['refused', 'refused', 'refused', 'refused']);
  });

  test('draws a PDF beside its own thread, JPEG 2000 images included', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: pdf([['The oven heats the bread slowly.']], { image: RED }) });
    await host.words(PASSAGE, 1);
    expect(page.workers().map((worker) => worker.url().split(':')[0])).toEqual(['blob']);
    const middle = () => host.sheet(1).locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
      const [x, y] = [(72 + 100) / 612, (792 - 400) / 792];
      return [...canvas.getContext('2d')!.getImageData(x * canvas.width, y * canvas.height, 1, 1).data.slice(0, 3)];
    });
    await expect.poll(middle).toEqual([200, 30, 30]);
    expect(host.console.filter((line) => /Content Security Policy|worker/i.test(line))).toEqual([]);
    expect(host.outside).toEqual([]);
  });

  test('still draws under a policy that forbids the worker, and says so', async ({ page, host }) => {
    await host.connect('reader-without-worker');
    await host.show({ file: BREAD });
    await host.words(PASSAGE, 1);
    expect(page.workers()).toEqual([]);
    expect(await host.last('view')).toMatchObject({ state: 'ready', worker: false });
  });
});

test.describe('a selection', () => {
  test('comes back as a mark over the same words', async ({ host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    await host.select(PASSAGE, 2);
    const chosen = await selection(host);
    expect(chosen).toMatchObject({ quote: PASSAGE, page: 2 });
    expect(covered(await host.words(PASSAGE, 2), { x: chosen.box.left, y: chosen.box.top, ...chosen.box })).toBeGreaterThan(0.8);
    await host.show({ file: BREAD }, [saved(chosen)]);
    await host.expectMarkOver(PASSAGE, 2);
    await expect(host.marks(1)).toHaveCount(0);
    // A mark never stands in the way of the text below it.
    await host.forget();
    await host.select(PASSAGE, 2);
    expect((await selection(host)).quote).toBe(PASSAGE);
    expect(await host.sent('activate')).toEqual([]);
  });

  test('on a full page stays on the picture after a jump into the text', async ({ host }) => {
    // Every line adds to the height of the invisible text. From about sixty on, it is taller than the page.
    const columns = [72, 250, 430].flatMap((left, column) => Array.from({ length: 26 }, (_, n): Line => [left, n, `Column ${column + 1} line ${n + 1} here`]));
    await host.connect();
    await host.show({ file: pdf([columns]) });
    await host.words('Column 3 line 26', 1);
    const text = await host.words('Column 2 line 14', 1);
    const sheet = (await host.sheet(1).boundingBox())!;
    // The file puts line 14 at 720 - 13 * 28 points above the lower edge of a page of 792.
    expect(Math.abs((text.y + text.height - sheet.y) / sheet.height - (1 - 356 / 792))).toBeLessThan(0.01);
  });

  test('can be copied out of the frame', async ({ page, host, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await host.connect();
    await host.show({ file: BREAD });
    await host.select(PASSAGE, 1);
    await selection(host);
    await page.keyboard.press('Control+C');
    await page.evaluate(() => { document.body.tabIndex = 0; document.body.focus(); });
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PASSAGE);
  });

  test('takes the line, not the page, when the mouse is released in the margin', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    const line = await host.words('The oven heats the bread slowly.', 1);
    const sheet = (await host.sheet(1).boundingBox())!;
    await page.mouse.move(line.x + 1, line.y + line.height / 2);
    await page.mouse.down();
    await page.mouse.move(sheet.x + sheet.width - 15, line.y + line.height / 2, { steps: 8 });
    await page.mouse.up();
    expect((await selection(host)).quote).toBe('The oven heats the bread slowly.');
  });

  test('across two pages is refused with the reason', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: pdf([Array.from({ length: 24 }, (_, i) => `Line ${i + 1} of the recipe.`), ['It goes on here.']]) });
    await host.words('It goes on', 2);
    const from = await host.words('Line 24', 1);
    const next = (await host.sheet(2).boundingBox())!;
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, next.y + 0.1 * next.height, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => host.last('selection')).toMatchObject({ empty: true, reason: 'pages' });
  });

  test('is gone after the host has cleared it', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    await host.select(PASSAGE, 1);
    await selection(host);
    await host.say('selection.clear');
    await expect.poll(() => page.frames()[1].evaluate(() => String(getSelection()))).toBe('');
  });
});

test.describe('a saved mark', () => {
  test('without a place is drawn where its words occur once, and listed where they occur twice', async ({ host }) => {
    const file = pdf([['Bake it. Rest it.', 'Bake it. Slice it.']]);
    await host.connect();
    await host.show({ file }, [
      { id: 'once', kind: 'highlight', quote: 'Slice it.' },
      { id: 'twice', kind: 'comment', quote: 'Bake it.', tooltip: 'Which one?' },
    ]);
    await host.expectMarkOver('Slice it.', 1);
    await expect(host.root.getByText('Location ambiguous').first()).toBeVisible();
    await host.say('focus', { token: 'a', mark: { kind: 'comment', id: 'twice' } });
    await expect.poll(() => host.last('focused')).toMatchObject({ token: 'a', outcome: 'ambiguous' });
  });

  test('that is wrong does not take the others with it', async ({ host }) => {
    await host.connect();
    await host.show({ file: BREAD }, [
      { id: 'has a space', kind: 'highlight', quote: PASSAGE },
      { id: 'good', kind: 'highlight', quote: 'Let it rest' },
      { id: 'bad', kind: 'highlight', quote: PASSAGE, pdf: { pageStart: 1, pageEnd: 1, rects: 'wide' } },
    ]);
    await host.expectMarkOver('Let it rest', 1);
    expect(host.console.filter((line) => line.includes('malformed'))).toHaveLength(1);
  });

  test('needs no text when it has rectangles, and keeps to its page when it has none', async ({ host }) => {
    await host.connect();
    await host.show({ file: pdf([[]]) }, [{ id: 'scan', kind: 'highlight', quote: 'Unreadable', pdf: { pageStart: 1, pageEnd: 1, rects: [{ page: 1, x: 0.1, y: 0.4, width: 0.3, height: 0.1 }] } }]);
    await expect(host.marks(1)).toHaveCount(1);
    await host.show({ file: BREAD }, [{ id: 'cited', kind: 'task', quote: PASSAGE, pdf: { pageStart: 2, pageEnd: 2, rects: [] } }]);
    await host.expectMarkOver(PASSAGE, 2);
    await expect(host.marks(1)).toHaveCount(0);
  });

  test('reports a click with its name, and Escape goes to the host', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    await host.select(PASSAGE, 1);
    const mark = saved(await selection(host), 'c1', 'comment');
    await host.say('selection.clear');
    await host.say('marks', { revision: 2, items: [mark, { ...mark, id: 'h1', kind: 'highlight' }] });
    await expect(host.marks(1)).toHaveCount(2);
    const at = await host.words(PASSAGE, 1);
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect.poll(() => host.last('activate')).toMatchObject({ marks: [{ kind: 'comment', id: 'c1' }, { kind: 'highlight', id: 'h1' }] });
    await page.keyboard.press('Escape');
    await expect.poll(() => host.last('key')).toMatchObject({ key: 'Escape' });
  });

  test('on a page that no longer exists is answered, not waited for', async ({ host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    await host.say('focus', { token: 'p', page: 9 });
    await expect.poll(() => host.last('focused')).toMatchObject({ token: 'p', outcome: 'no-page', pages: 2 });
  });
});

test.describe('the bytes of a PDF', () => {
  test('are asked for in pieces, and only as many as the page needs', async ({ host }) => {
    await host.connect();
    await host.show({ file: LONG });
    await host.words('This is sheet 1 of', 1);
    const reads = await host.requests('bytes.read');
    expect(Math.max(...reads.map(({ args }) => args.end - args.start))).toBeLessThanOrEqual(1024 * 1024);
    expect(reads.reduce((sum, { args }) => sum + args.end - args.start, 0)).toBeLessThan(LONG.length / 2);
  });

  test('that fail are reported, and Retry reads on from the same page', async ({ host }) => {
    await host.connect();
    await host.answer(function (this: any, { args }: any) {
      const middle = args.start > this.file.byteLength * 0.3 && args.start < this.file.byteLength * 0.8;
      return middle && !this.repaired ? { status: 500, message: 'The storage is busy.' } : { data: { bytes: this.file.slice(args.start, args.end) } };
    });
    await host.show({ file: LONG });
    await host.words('This is sheet 1 of', 1);
    await host.say('focus', { token: 'deep', page: 20 });
    await expect(host.problem()).toBeVisible();
    await expect.poll(async () => (await host.last('view'))?.error).toMatchObject({ retryable: true });
    await host.page.evaluate('host.repaired = true');
    await host.problem().getByRole('button', { name: 'Retry' }).click();
    await host.words('This is sheet 20 of', 20);
    await expect(host.problem()).toHaveCount(0);
  });

  for (const [name, answer, code] of [
    ['a lost right to read', () => ({ status: 403, message: 'No access.' }), 'access_denied'],
    ['a file that was removed', () => ({ status: 404, message: 'Gone.' }), 'document_not_found'],
    ['a file that has changed', () => ({ code: 'changed', message: 'Changed.' }), 'changed'],
    ['fewer bytes than asked for', () => ({ data: { bytes: new ArrayBuffer(10) } }), 'changed'],
    ['something that is not bytes', () => ({ data: { bytes: 'PDF' } }), 'changed'],
  ] as const) {
    test(`that end in ${name} show a reason at once`, async ({ host }) => {
      await host.connect();
      await host.answer(answer);
      await host.show({ file: BREAD });
      await expect.poll(async () => (await host.last('view'))?.error?.code).toBe(code);
      await expect(host.problem()).toBeVisible();
      await expect(host.sheet(1).locator('canvas')).toHaveCount(0);
    });
  }
});

test.describe('an earlier document', () => {
  test('leaves nothing behind, even when its bytes and marks arrive late', async ({ page, host }) => {
    await host.connect();
    await host.answer(function (this: any, request: any) { (this.late ??= []).push(request); return null; });
    const old = await host.show({ file: pdf([['Secret of the first document.']]) });
    await expect.poll(() => host.requests('bytes.read')).not.toHaveLength(0);
    const first = await page.evaluate('[...new Uint8Array(host.file)]') as number[];
    await host.answer(function (this: any, { args }: any) { return { data: { bytes: this.file.slice(args.start, args.end) } }; });
    await host.show({ file: BREAD });
    await host.words(PASSAGE, 1);
    await page.evaluate(({ bytes }) => {
      const at = host as any;
      for (const { requestId, args } of at.late) at.result(requestId, { data: { bytes: new Uint8Array(bytes).slice(args.start, args.end).buffer } });
    }, { bytes: first });
    await host.forget();
    await host.say('marks', { documentKey: old, revision: 9, items: [{ id: 'old', kind: 'highlight', quote: PASSAGE, start: 0, end: 0, pdf: { pageStart: 1, pageEnd: 1, rects: [{ page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }] } }] });
    await page.waitForTimeout(500);
    await expect(host.sheet(1)).not.toContainText('Secret');
    await expect(host.marks(1)).toHaveCount(0);
    expect((await host.sent('view')).concat(await host.sent('layout')).filter((payload) => payload.documentKey === old)).toEqual([]);
  });

  test('and a stranger’s messages change nothing', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: BREAD });
    await host.words(PASSAGE, 1);
    const mark = { id: 'x', kind: 'highlight', quote: PASSAGE, pdf: { pageStart: 1, pageEnd: 1, rects: [{ page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.1 }] } };
    await host.say('marks', { revision: 5, items: [mark] }, { sessionId: 'another-session' });
    await host.say('marks', { revision: 6, items: [mark] }, { apiVersion: 2 });
    await page.evaluate(({ mark }) => {
      const at = host as any;
      at.frame.contentWindow.postMessage({ apiVersion: 1, sessionId: at.sessionId, type: 'marks', payload: { documentKey: at.documentKey, revision: 7, items: [mark] } }, '*');
    }, { mark });
    for (const items of [null, 'all', [{ id: 1 }], [{ ...mark, pdf: { pageStart: 1, pageEnd: 1, rects: 'wide' } }]]) await host.say('marks', { revision: 8, items });
    await page.waitForTimeout(300);
    await expect(host.marks(1)).toHaveCount(0);
    await host.say('marks', { revision: 9, items: [mark] });
    await expect(host.marks(1)).toHaveCount(1);
  });
});

test.describe('in a page that scrolls by itself', () => {
  test('the frame never scrolls, and the host is asked to bring a mark into view', async ({ page, host }) => {
    await host.connect();
    const mark = { id: 'far', kind: 'highlight', quote: 'This is sheet 30', pdf: { pageStart: 30, pageEnd: 30, rects: [{ page: 30, x: 0.117, y: 0.075, width: 0.16, height: 0.02 }] } };
    await host.show({ file: LONG, scroll: 'host', bar: 'host' }, [mark]);
    await host.words('This is sheet 1 of', 1);
    // The place of a mark is known before its page is drawn, so a host can put a card beside it.
    await expect.poll(async () => (await host.last('layout'))?.marks).toMatchObject([{ kind: 'highlight', id: 'far', block: '30' }]);
    await expect(host.sheet(30).locator('canvas')).toHaveCount(0);
    await page.evaluate('host.scroll = "ignored"');
    await host.say('focus', { token: 'f', mark: { kind: 'highlight', id: 'far' } });
    await expect.poll(() => host.last('reveal')).toMatchObject({ block: 'center' });
    await page.waitForTimeout(1000);
    expect((await host.last('focused'))?.outcome).not.toBe('shown');
    await page.evaluate('host.scroll = "host"');
    await host.say('focus', { token: 'g', mark: { kind: 'highlight', id: 'far' } });
    await expect.poll(() => host.last('focused')).toMatchObject({ token: 'g', outcome: 'shown', page: 30 });
    const middle = (await host.marks(30).boundingBox())!.y / page.viewportSize()!.height;
    expect(Math.abs(middle - 0.5)).toBeLessThan(0.15);
    expect(await page.frames()[1].evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
    const [reported, drawn] = [(await host.last('layout'))!.marks[0].rects[0], await host.marks(30).boundingBox()];
    const top = await page.evaluate(() => scrollY);
    expect(Math.abs(reported.top - top - drawn!.y)).toBeLessThan(2);
  });

  test('the host’s own bar zooms and searches', async ({ host }) => {
    await host.connect();
    await host.show({ file: BREAD, scroll: 'host', bar: 'host' });
    const before = await host.words(PASSAGE, 1);
    const control = async (id: string) => (await host.last('view'))!.controls.find((entry: { id: string }) => entry.id === id);
    await expect(host.root.getByRole('toolbar')).toHaveCount(0);
    expect((await control('zoom')).text).toMatch(/^\d+%$/);
    await host.say('control', { id: 'zoom-in' });
    await expect.poll(async () => (await host.words(PASSAGE, 1)).width).toBeGreaterThan(before.width * 1.05);
    await host.say('control', { id: 'find', value: PASSAGE });
    await expect.poll(async () => (await control('find')).status).toBe('1 / 2');
    await host.say('control', { id: 'find', value: PASSAGE });
    await expect.poll(async () => (await control('find')).status).toBe('2 / 2');
    await host.say('control', { id: 'find-previous', value: PASSAGE });
    await expect.poll(async () => (await control('find')).status).toBe('1 / 2');
  });
});

test.describe('in a page that scrolls by itself, a person', () => {
  const STEPS = Array.from({ length: 120 }, (_, i) => `Step ${i + 1}: stir slowly.`);
  const scrolled = (host: PluginHost) => host.page.evaluate(() => scrollY);

  test('scrolls with the wheel and the keyboard, and the page number follows', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: LONG, scroll: 'host', bar: 'host' });
    const text = await host.words('This is sheet 1 of', 1);
    await page.mouse.move(text.x, text.y);
    await page.mouse.wheel(0, 3000);
    await expect.poll(() => scrolled(host)).toBeGreaterThan(2500);
    await expect.poll(async () => (await host.last('view'))?.page).toBe(4);
    const before = await scrolled(host);
    await page.mouse.click(text.x, 300);
    await page.keyboard.press('PageDown');
    await expect.poll(() => scrolled(host)).toBeGreaterThan(before + 300);
  });

  test('jumps with the thumbnails, which stay in view', async ({ host }) => {
    await host.connect();
    await host.show({ file: LONG, scroll: 'host', bar: 'host', preferences: { sidebarOpen: true } });
    await host.root.getByRole('button', { name: 'Go to page 5' }).click();
    await expect(host.sheet(5).locator('canvas')).toBeInViewport();
    await host.root.getByRole('button', { name: 'Go to page 30' }).click();
    await expect(host.sheet(30).locator('canvas')).toBeInViewport();
    await expect.poll(async () => (await host.last('view'))?.page).toBe(30);
    await expect(host.root.getByRole('button', { name: 'Go to page 30' })).toBeInViewport();
    // Pages far away are released again, or a long document would fill the memory.
    await expect(host.sheet(5).locator('canvas')).toHaveCount(0);
  });

  test('echoes only the zoom that actually restored the page', async ({ host }) => {
    await host.connect();
    await host.show({ file: BREAD, scroll: 'host', bar: 'host', preferences: { sidebarOpen: true } });
    await host.words(PASSAGE, 1);
    await host.say('control', { id: 'zoom-reset', zoomId: 1 });
    await host.say('control', { id: 'zoom-in', zoomId: 2 });
    await host.say('control', { id: 'zoom-out', zoomId: 3 });
    const numbered = async () => (await host.sent('reveal')).flatMap((p) => p.zoomId === undefined ? [] : [p.zoomId]);
    await expect.poll(numbered).toEqual([2, 3]);
    const changes = (await host.sent('layout')).filter((layout) => layout.zoom);
    expect(changes.map((layout) => layout.zoom.zoomId)).toEqual([2, 3]);
    expect(changes[0].zoom.sheets).toHaveLength(2);
    expect(changes[0].zoom.sheets[1].slice(2)).toEqual(changes[1].zoom.sheets[1].slice(0, 2));
    await host.root.getByRole('button', { name: 'Go to page 2' }).click();
    await expect.poll(() => host.last('reveal')).toMatchObject({ navigation: true });
    expect(await host.last('reveal')).not.toHaveProperty('zoomId');
    const before = (await host.sent('reveal')).length;
    await host.say('control', { id: 'zoom-in' });
    await expect.poll(async () => (await host.sent('reveal')).length).toBeGreaterThan(before);
    expect(await host.last('reveal')).not.toHaveProperty('zoomId');
    expect(await numbered()).toEqual([2, 3]);
  });

  test('zooms without losing the place, even on the last page', async ({ page, host }) => {
    await host.connect();
    await host.show({ file: LONG, scroll: 'host', bar: 'host' });
    await host.words('This is sheet 1 of', 1);
    await host.say('focus', { token: 'z', page: 40 });
    await expect.poll(() => host.last('focused')).toMatchObject({ token: 'z', outcome: 'shown' });
    const place = async () => {
      const sheet = (await host.sheet(40).boundingBox())!;
      return { share: -sheet.y / sheet.height, height: sheet.height };
    };
    await page.evaluate(() => scrollBy(0, 150));
    const before = await place();
    for (const id of ['zoom-in', 'zoom-in', 'zoom-out', 'zoom-reset']) {
      const { height } = await place();
      await host.say('control', { id });
      await expect.poll(async () => (await place()).height).not.toBe(height);
      await expect.poll(async () => Math.abs((await place()).share - before.share)).toBeLessThan(0.03);
    }
  });

  test('selects past the lower edge by dragging', async ({ page, host }) => {
    await host.connect();
    await host.show({ kind: 'markdown', text: STEPS.join('\n\n'), scroll: 'host', bar: 'host' });
    const from = await host.words('Step 12:');
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 90, page.viewportSize()!.height - 6, { steps: 10 });
    // A hand is never quite still.
    for (let i = 0; i < 40 && (await scrolled(host)) < 900; i += 1) {
      await page.waitForTimeout(100);
      await page.mouse.move(from.x + 90 + (i % 2), page.viewportSize()!.height - 6);
    }
    expect(await scrolled(host)).toBeGreaterThan(900);
    await page.mouse.up();
    const { quote } = await selection(host);
    expect(quote).toMatch(/^Step 12:/);
    expect(quote).toContain('Step 30:');
    const stopped = await scrolled(host);
    await page.waitForTimeout(400);
    expect(await scrolled(host)).toBe(stopped);
  });

  test('is brought to a mark far down in a text', async ({ host }) => {
    await host.connect();
    await host.show({ kind: 'markdown', text: STEPS.join('\n\n'), scroll: 'host', bar: 'host' }, [{ id: 'm', kind: 'question', quote: 'Step 100: stir slowly.' }]);
    await host.say('focus', { token: 't', mark: { kind: 'question', id: 'm' } });
    await expect.poll(() => host.last('focused')).toMatchObject({ token: 't', outcome: 'shown' });
    await expect(host.textMarks()).toBeInViewport();
  });
});

test('a text from right to left is announced as such, and keeps its marks', async ({ host }) => {
  await host.connect();
  await host.show({ kind: 'markdown', text: 'اعجن العجين جيدا ثم انتظر ساعة.', scroll: 'host', bar: 'host' });
  await host.select('العجين جيدا');
  const { quote, start, end } = await selection(host);
  expect(quote).toBe('العجين جيدا');
  await expect.poll(async () => (await host.last('layout'))?.direction).toBe('rtl');
  await host.say('marks', { revision: 2, items: [{ id: 'm', kind: 'highlight', quote, start, end }] });
  await expect(host.textMarks()).toHaveText(quote);
});

test('documents that were closed or could not be read leave no worker behind', async ({ page, host }) => {
  await host.connect();
  for (const file of [BREAD, pdf([['Secret.']], { locked: true }), LONG, Buffer.from('not a PDF at all'), BREAD]) {
    await host.forget();
    await host.show({ file });
    await expect.poll(async () => (await host.last('view'))?.state).toMatch(/ready|error/);
  }
  await expect.poll(() => page.workers().length).toBe(1);
});

test('the thumbnails stand beside the pages, and make room when the frame is narrow', async ({ page, host }) => {
  await host.connect();
  await host.show({ file: BREAD, preferences: { sidebarOpen: true } });
  await host.words(PASSAGE, 1);
  const rail = host.root.getByRole('complementary', { name: 'Document navigation' });
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(async () => {
      const [side, sheet] = [(await rail.boundingBox())!, (await host.sheet(1).boundingBox())!];
      expect(side.x + side.width).toBeLessThanOrEqual(sheet.x);
      expect(sheet.x + sheet.width).toBeLessThanOrEqual(width);
    }).toPass({ timeout: 5000 });
  }
  await page.setViewportSize({ width: 680, height: 720 });
  await expect(rail).toBeHidden();
});

test('a file that changed under the same name is opened again', async ({ page, host }) => {
  const [old, next] = ['old', 'new'].map((word) => pdf([[`This is the ${word} text.`]]));
  await host.connect();
  await host.show({ file: old });
  await host.words('the old text', 1);
  await page.evaluate((bytes) => {
    const at = host as any;
    at.file = new Uint8Array(bytes).buffer;
    at.say('document', { title: 'Document', kind: 'pdf', bytes: { length: bytes.length, version: '2' }, scroll: 'reader', bar: 'reader', preferences: {}, images: 'ask' });
  }, [...next]);
  await host.words('the new text', 1);
  await expect(host.sheet(1)).not.toContainText('the old text');
});

test.describe('a text document', () => {
  for (const [kind, text, words] of [
    ['markdown', '# Bread\n\nKnead it. **Wait** for an hour.', 'for an hour'],
    ['text', 'Knead it.\n  Wait for an hour.', 'for an hour'],
    ['html', '<h1>Bread</h1><p>Knead it. Wait for an hour.</p><script>window.ran = true</script>', 'for an hour'],
    ['csv', 'Step,Note\nKnead,"well, for an hour"\n', 'for an hour'],
  ]) {
    test(`(${kind}) takes a mark and shows it again`, async ({ page, host }) => {
      await host.connect();
      await host.show({ kind, text });
      await host.select(words);
      const { quote, start, end } = await selection(host);
      expect(quote).toBe(words);
      await host.show({ kind, text }, [{ id: 'm', kind: 'comment', quote, start, end }]);
      await expect(host.textMarks()).toHaveText(words);
      await host.textMarks().click();
      await expect.poll(() => host.last('activate')).toMatchObject({ marks: [{ kind: 'comment', id: 'm' }] });
      expect(await page.frames()[1].evaluate(() => (window as { ran?: boolean }).ran)).toBeUndefined();
    });
  }

  test('gets its images and links only through the host', async ({ page, host }) => {
    await host.connect();
    await host.answer(({ action }) => (action === 'image.read'
      ? { data: { bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>').buffer, type: 'image/svg+xml' } }
      : { data: {} }));
    await host.show({ kind: 'markdown', text: '[The next page](./next.md#rest)\n\n![Loaf](https://images.example/loaf.png)' });
    await expect(host.root.getByRole('button', { name: /images\.example/ })).toBeVisible();
    expect(await host.requests('image.read')).toEqual([]);
    await host.root.getByRole('button', { name: /images\.example/ }).click();
    await expect.poll(() => host.text().locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(40);
    expect((await host.requests('image.read')).map(({ args }) => args)).toEqual([{ src: 'https://images.example/loaf.png' }]);
    await host.root.getByRole('link', { name: 'The next page' }).click();
    await expect.poll(async () => (await host.requests('link.open')).map(({ args }) => args)).toEqual([{ href: './next.md#rest' }]);
    expect(page.context().pages()).toHaveLength(1);
    expect(host.outside).toEqual([]);
  });
});

test('the sidebar opens as the host remembers it, and a change is given to the host', async ({ host }) => {
  await host.connect();
  await host.show({ file: LONG, preferences: { sidebarOpen: true } });
  await host.root.getByRole('button', { name: 'Go to page 30' }).click();
  await host.words('This is sheet 30 of', 30);
  await host.root.getByRole('button', { name: /sidebar|thumbnails/i }).first().click();
  await expect.poll(async () => (await host.requests('preferences.write')).map(({ args }) => args)).toEqual([{ sidebarOpen: false }]);
  await expect(host.root.getByRole('button', { name: 'Go to page 30' })).toHaveCount(0);
});
