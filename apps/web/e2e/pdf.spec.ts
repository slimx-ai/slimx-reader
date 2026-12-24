import { pdf } from './support/pdf';
import { covered, expect, test } from './support/reader';

const PASSAGE = 'heats the bread';
const BAKING = pdf([['The oven heats the bread slowly.', 'Let it rest for ten minutes.'], ['The oven heats the bread again.']]);
/** Page 30 says something that no other page says. */
const LONG = pdf(
  Array.from({ length: 40 }, (_, i) => [`This is sheet ${i + 1} of the manual.`, i === 29 ? 'Descale the kettle monthly.' : 'Nothing new here.']),
  { outline: [['Basics', 1], ['Descaling', 30]] },
);

test.describe('a saved mark', () => {
  test('lies over its words after zooming and after a reload', async ({ page, reader }) => {
    await reader.open('bread.pdf', BAKING);
    await reader.select(PASSAGE, 1);
    expect(await reader.selected()).toBe(PASSAGE);
    await reader.highlight('Green');
    await reader.expectMarkOver(PASSAGE, 1);
    const before = await reader.words(PASSAGE, 1);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(async () => (await reader.words(PASSAGE, 1)).width).toBeGreaterThan(before.width * 1.1);
    await reader.expectMarkOver(PASSAGE, 1);
    const color = await reader.marks().evaluate((mark) => getComputedStyle(mark).backgroundColor);
    await page.reload();
    await reader.expectMarkOver(PASSAGE, 1);
    expect(await reader.marks().evaluate((mark) => getComputedStyle(mark).backgroundColor)).toBe(color);
  });

  test('stays on its own page when another page has the same words', async ({ page, reader }) => {
    await reader.open('twice.pdf', BAKING);
    await reader.select(PASSAGE, 2);
    await reader.highlight();
    await reader.expectMarkOver(PASSAGE, 2);
    await page.reload();
    await reader.expectMarkOver(PASSAGE, 2);
    await expect(reader.marks(1)).toHaveCount(0);
  });

  test('can be recoloured and removed', async ({ page, reader }) => {
    await reader.open('recolour.pdf', BAKING);
    await reader.select(PASSAGE, 1);
    await reader.highlight('Yellow');
    await reader.expectMarkOver(PASSAGE, 1);
    const fill = () => reader.marks().evaluate((mark) => getComputedStyle(mark).backgroundColor);
    const yellow = await fill();
    const at = await reader.words(PASSAGE, 1);
    const click = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await click();
    await page.getByRole('button', { name: 'Recolor Blue' }).click();
    await expect.poll(fill).not.toBe(yellow);
    await click();
    await page.getByRole('toolbar', { name: 'Highlight actions' }).getByRole('button', { name: /remove|delete/i }).click();
    await expect(reader.marks()).toHaveCount(0);
    await page.reload();
    await reader.words(PASSAGE, 1);
    await expect(reader.marks()).toHaveCount(0);
  });

  test('is not made from a selection that runs into the next page', async ({ page, reader }) => {
    await reader.open('across.pdf', pdf([Array.from({ length: 24 }, (_, i) => `Line ${i + 1} of the recipe.`), ['It goes on here.']]));
    const from = await reader.words('Line 24', 1);
    const next = (await reader.sheet(2).boundingBox())!;
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, next.y + 0.1 * next.height, { steps: 12 });
    await page.mouse.up();
    expect(await reader.selected()).toContain('goes');
    await page.waitForTimeout(300);
    await expect(page.getByRole('button', { name: 'Highlight Yellow' })).toHaveCount(0);
  });

  test('never covers more than one page when the mouse is released beside the document', async ({ page, reader }) => {
    await reader.open('beside.pdf', BAKING);
    const from = await reader.words('Let it rest', 1);
    await page.mouse.move(from.x + 1, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(page.viewportSize()!.width - 60, page.viewportSize()!.height - 40, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const highlight = page.getByRole('button', { name: 'Highlight Yellow' });
    // Refusing it is right, and so is ending at the edge of the page.
    if (!(await highlight.count())) return;
    const saved = page.waitForRequest((request) => request.method() === 'POST');
    await highlight.click();
    expect((await saved).postDataJSON().quote).not.toContain('again');
  });
});

test('a rough drag selects whole words, and a triple click the paragraph', async ({ page, reader }) => {
  await reader.open('recipe.pdf', pdf([['Knead the dough', 'for ten minutes.', '', 'Then bake it.']]));
  const word = await reader.words('the dough', 1);
  const middle = word.y + word.height / 2;
  await page.mouse.move(word.x + 8, middle);
  await page.mouse.down();
  await page.mouse.move(word.x + word.width - 12, middle, { steps: 6 });
  await page.mouse.up();
  await expect.poll(reader.selected).toBe('the dough');
  // The keyboard moves by letters on purpose, so nothing is rounded.
  await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForTimeout(200);
  expect(await reader.selected()).toBe('the doug');
  await page.mouse.click(word.x + 8, middle, { clickCount: 3 });
  await expect.poll(async () => (await reader.selected()).replace(/\s+/g, ' ')).toMatch(/^Knead the dough ?for ten minutes\.$/);
});

test('a triple click stays in its column', async ({ page, reader }) => {
  await reader.open('columns.pdf', pdf([[[72, 0, 'Left one'], [72, 1, 'left two.'], [330, 0, 'Right one'], [330, 1, 'right two.']]]));
  const word = await reader.words('left two', 1);
  await page.mouse.click(word.x + 8, word.y + word.height / 2, { clickCount: 3 });
  await expect.poll(async () => (await reader.selected()).replace(/\s+/g, ' ')).toMatch(/^Left one ?left two\.$/);
});

test('an outline can be nested, lead nowhere, or be missing', async ({ page, reader }) => {
  const outline = page.getByRole('tablist', { name: 'Sidebar view' }).getByRole('tab').nth(1);
  await reader.open('outline.pdf', pdf([['One.'], ['Two.'], ['Three.']], { outline: [['Baking', null], ['Oven', 3, true], ['Rest', 2]] }));
  await outline.click();
  await page.getByRole('button', { name: 'Oven' }).click();
  await expect(page.getByText('Page 3 / 3')).toBeVisible();
  await page.getByRole('button', { name: 'Baking' }).click();
  await expect(page.getByText('Page 3 / 3')).toBeVisible();
  await reader.open('none.pdf', BAKING);
  await outline.click();
  await expect(page.getByText('no outline')).toBeVisible();
});

test('a comment stays beside its passage, also after a reload', async ({ page, reader }) => {
  await reader.open('comment.pdf', BAKING);
  await reader.select(PASSAGE, 1);
  await reader.comment('Ask the baker why.');
  await reader.expectMarkOver(PASSAGE, 1);
  await page.reload();
  await reader.expectMarkOver(PASSAGE, 1);
  await page.locator('.comment-pin').click();
  await expect(page.locator('.comment-card')).toContainText('Ask the baker why.');
});

test.describe('a long document', () => {
  test('draws distant pages only when they are needed, and their marks return with them', async ({ page, reader }) => {
    await reader.open('manual.pdf', LONG);
    await expect(page.getByText('Page 1 / 40')).toBeVisible();
    await reader.words('This is sheet 1 of', 1);
    await expect(reader.sheet(30).locator('canvas')).toHaveCount(0);

    await page.getByRole('button', { name: 'Go to page 30' }).click();
    await reader.select('Descale the kettle', 30);
    await reader.highlight();
    await reader.expectMarkOver('Descale the kettle', 30);

    await page.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(reader.sheet(30).locator('canvas')).toHaveCount(0);
    await page.getByRole('tablist', { name: 'Sidebar view' }).getByRole('tab').nth(1).click();
    await page.getByRole('button', { name: 'Descaling' }).click();
    await expect(page.getByText('Page 30 / 40')).toBeVisible();
    await reader.expectMarkOver('Descale the kettle', 30);
  });

  test('is searched on every page, forwards and backwards', async ({ page, reader }) => {
    await reader.open('search.pdf', LONG);
    await expect(page.getByText('Page 1 / 40')).toBeVisible();
    const find = page.getByRole('searchbox', { name: 'Search the PDF text' });
    await find.fill('descale the KETTLE');
    await find.press('Enter');
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await expect(async () => {
      const box = await page.locator('.pdf-find-box').first().boundingBox();
      expect(covered(await reader.words('Descale the kettle', 30), box!)).toBeGreaterThan(0.8);
    }).toPass();
    await find.fill('sheet 1');
    await find.press('Enter');
    await expect(page.getByText('1 / 11', { exact: true })).toBeVisible();
    await find.press('Shift+Enter');
    await expect(page.getByText('11 / 11', { exact: true })).toBeVisible();
    await find.fill('microwave');
    await find.press('Enter');
    await expect(page.getByText('No matches')).toBeVisible();
    await expect(page.locator('.pdf-find-box')).toHaveCount(0);
  });
});

test.describe('a PDF that cannot be shown', () => {
  test('because it is locked says so, and the next document opens as usual', async ({ page, reader }) => {
    await reader.open('locked.pdf', pdf([['Secret.']], { locked: true }));
    await expect(reader.problem()).toContainText('password');
    await expect(reader.problem().getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await reader.open('bread.pdf', BAKING);
    await reader.words(PASSAGE, 1);
    await expect(reader.problem()).toHaveCount(0);
  });

  test('because its worker is missing says so, and Retry opens it', async ({ page, reader }) => {
    const worker = '**/pdf.worker*';
    await page.route(worker, (route) => route.abort());
    await reader.open('worker.pdf', BAKING);
    await expect(reader.problem()).toContainText('worker');
    await page.unroute(worker);
    await reader.problem().getByRole('button', { name: 'Retry' }).click();
    await reader.words(PASSAGE, 1);
  });
});

test('a PDF is read outside the page’s own thread', async ({ page, reader }) => {
  await reader.open('thread.pdf', BAKING);
  await reader.words(PASSAGE, 1);
  expect(page.workers().map((worker) => new URL(worker.url()).pathname)).toContain('/pdf.worker.min.mjs');
});

test('a scan shows its pages, and says that it has no text', async ({ page, reader }) => {
  await reader.open('scan.pdf', pdf([[]]));
  await expect(reader.sheet(1).locator('canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.getByText(/may be scanned/)).toBeVisible();
});

test('opening another document leaves nothing of the first one', async ({ page, reader }) => {
  await reader.open('first.pdf', BAKING);
  await reader.select(PASSAGE, 1);
  await reader.comment('Only for the first.');
  await reader.expectMarkOver(PASSAGE, 1);
  await reader.open('second.pdf', BAKING);
  await reader.words(PASSAGE, 1);
  await page.waitForTimeout(300);
  await expect(reader.marks()).toHaveCount(0);
  await expect(page.locator('.comment-pin')).toHaveCount(0);
});
