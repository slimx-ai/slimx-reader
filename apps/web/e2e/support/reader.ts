import { randomUUID } from 'node:crypto';
import { test as base, expect, type FrameLocator, type Page } from '@playwright/test';

export { expect };

export type Box = { x: number; y: number; width: number; height: number };

/** How much of `inner` lies under `outer`, from 0 to 1. */
export function covered(inner: Box, outer: Box): number {
  const width = Math.min(inner.x + inner.width, outer.x + outer.width) - Math.max(inner.x, outer.x);
  const height = Math.min(inner.y + inner.height, outer.y + outer.height) - Math.max(inner.y, outer.y);
  return width > 0 && height > 0 ? (width * height) / (inner.width * inner.height) : 0;
}

/** What a person does with the Reader. The few class names the tests rely on are in this file only. */
export class Reader {
  /** Every address outside this computer that the page asked for. None of them is answered. */
  readonly outside: string[] = [];

  /** `root` is where the document is: the page itself, or the plugin's frame in a host's page. */
  constructor(readonly page: Page, readonly root: Page | FrameLocator = page) {}

  async block() {
    await this.page.context().route(
      (url) => /^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1',
      (route) => {
        this.outside.push(new URL(route.request().url()).hostname);
        return route.abort();
      },
    );
  }

  /** Adds a file to the library and opens it. */
  async open(name: string, content: Buffer | string) {
    const file = `${randomUUID().slice(0, 8)}-${name}`;
    await this.page.goto('/');
    await this.page.setInputFiles('input[type="file"]', { name: file, mimeType: '', buffer: Buffer.from(content) });
    await this.page.getByText(file).first().click();
    await expect(this.page.getByRole('heading', { name: file })).toBeVisible();
    return file;
  }

  sheet = (page: number) => this.root.locator(`.pdf-viewer-page-canvas[data-page="${page}"]`);
  marks = (page = 1) => this.sheet(page).locator('.pdf-annotation-layer > *');
  textMarks = () => this.root.locator('mark');
  text = () => this.root.locator('[data-reader-text]');
  /** A visible problem. The framework keeps an empty alert of its own in the page. */
  problem = () => this.root.getByRole('alert').filter({ hasText: /./ });

  /** Where these words are on the screen, on a PDF page or in a text document, once nothing moves. */
  async words(words: string, page?: number): Promise<Box> {
    const place = page ? this.sheet(page).locator('.textLayer') : this.text();
    await expect(place).toContainText(words);
    const box = await place.evaluate(async (root, wanted) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !node.textContent!.includes(wanted)) node = walker.nextNode();
      if (!node) throw new Error(`"${wanted}" is split over several lines or elements`);
      const range = document.createRange();
      const at = node.textContent!.indexOf(wanted);
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      node.parentElement!.scrollIntoView({ block: 'center' });
      const box = () => {
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      };
      for (let before = box(); ; ) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const now = box();
        if (now.x === before.x && now.y === before.y) return now;
        before = now;
      }
    }, words);
    const frame = this.root === this.page ? null : await this.page.locator('iframe').boundingBox();
    return { ...box, x: box.x + (frame?.x ?? 0), y: box.y + (frame?.y ?? 0) };
  }

  /** Selects words with the mouse, from the first letter to the last. */
  async select(words: string, page?: number) {
    const box = await this.words(words, page);
    const middle = box.y + box.height / 2;
    await this.page.mouse.move(box.x + 1, middle);
    await this.page.mouse.down();
    await this.page.mouse.move(box.x + box.width / 2, middle, { steps: 4 });
    await this.page.mouse.move(box.x + box.width - 1, middle, { steps: 4 });
    await this.page.mouse.up();
  }

  selected = () => this.page.evaluate(() => String(getSelection()));
  highlight = (color = 'Yellow') => this.page.getByRole('button', { name: `Highlight ${color}` }).click();

  async comment(text: string) {
    await this.page.getByRole('button', { name: 'Comment / Ask' }).click();
    await this.page.getByPlaceholder(/passage/).fill(text);
    await this.page.getByRole('button', { name: 'Comment', exact: true }).click();
  }

  /** The mark must lie over the words themselves, not merely exist. */
  async expectMarkOver(words: string, page: number) {
    await expect(async () => {
      const text = await this.words(words, page);
      const boxes = await Promise.all((await this.marks(page).all()).map((mark) => mark.boundingBox()));
      expect(boxes).toHaveLength(1);
      expect(covered(text, boxes[0]!)).toBeGreaterThan(0.8);
      expect(boxes[0]!.width).toBeLessThan(text.width * 1.3);
    }).toPass({ timeout: 10_000 });
  }
}

export const test = base.extend<{ reader: Reader }>({
  reader: async ({ page }, use) => {
    const reader = new Reader(page);
    await reader.block();
    await use(reader);
  },
});
