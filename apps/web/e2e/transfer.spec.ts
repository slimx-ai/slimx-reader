import { pdf } from './support/pdf';
import { expect, test } from './support/reader';
import { slowFile } from './support/slowFile';

// How a PDF arrives in pieces. The browser edition has the whole file already, so only the standalone
// edition, which asks its server for byte ranges, can be tested here.
test.skip(() => test.info().project.name === 'browser', 'reads the file from the browser itself');

const LARGE = pdf(Array.from({ length: 40 }, (_, i) => [`This is sheet ${i + 1} of the manual.`]), { padding: 100_000 });
const inTheMiddle = (start: number) => start > LARGE.length * 0.3 && start < LARGE.length * 0.8;

test('page 1 is readable while the middle of a large file is still on its way', async ({ page, reader }) => {
  await slowFile(page, LARGE, (start) => (inTheMiddle(start) ? 'stalls' : 'arrives'));
  await reader.open('large.pdf', LARGE);
  await reader.words('This is sheet 1 of', 1);
});

test('a piece that fails is reported, and the document is readable after Retry', async ({ page, reader }) => {
  let broken = true;
  await slowFile(page, LARGE, (start) => (broken && inTheMiddle(start) ? 'fails' : 'arrives'));
  await reader.open('broken.pdf', LARGE);
  await reader.words('This is sheet 1 of', 1);
  await page.getByRole('button', { name: 'Go to page 20' }).click();
  await expect(reader.problem()).toBeVisible();
  broken = false;
  await reader.problem().getByRole('button', { name: 'Retry' }).click();
  await page.getByRole('button', { name: 'Go to page 20' }).click();
  await reader.words('This is sheet 20 of', 20);
});
