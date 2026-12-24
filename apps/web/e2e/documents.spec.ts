import { docx } from './support/docx';
import { pdf } from './support/pdf';
import { expect, test } from './support/reader';

test.describe('a mark in a text document returns to the same words after a reload', () => {
  const files: [name: string, content: string | Buffer][] = [
    ['notes.md', '# Bread\n\nKnead it **well** and wait.\n\nThen wait again.'],
    ['notes.txt', 'Bread\n\nKnead it well and wait.\n\nThen wait again.'],
    ['oven.py', 'def wait():\n    return "again"\n\n# Then wait again.\n'],
    ['notes.docx', docx('Bread', 'Knead it well and wait.', 'Then wait again.')],
  ];
  for (const [name, content] of files) {
    test(name, async ({ page, reader }) => {
      await reader.open(name, content);
      await reader.select('Then wait again');
      await reader.highlight('Pink');
      await expect(reader.textMarks()).toHaveText('Then wait again');
      await page.reload();
      await expect(reader.textMarks()).toHaveText('Then wait again');
      await expect(reader.text()).toContainText('Then wait again');
    });
  }
});

test('nothing in a document runs, and nothing in it calls home', async ({ page, reader }) => {
  await reader.open('hostile.md', [
    'Before.',
    '<script>window.ran = "script"</script>',
    '<img src="x" onerror="window.ran = \'image\'">',
    '<a href="javascript:window.ran = \'link\'">Click me</a>',
    // Everything a browser would load by itself, each from a server of its own.
    '![pixel](https://image.example/a.png)',
    '<img srcset="https://srcset.example/a.png 1x" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">',
    '<picture><source srcset="https://picture.example/a.png"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></picture>',
    '<iframe src="https://frame.example/"></iframe>',
    '<video src="https://video.example/a.mp4" poster="https://poster.example/a.png" autoplay></video>',
    '<div style="background: url(https://style.example/a.png)">Styled</div>',
    '<style>body { background: url(https://sheet.example/a.png) }</style>',
    '<table background="https://table.example/a.png"><tr><td background="https://cell.example/a.png">Cell</td></tr></table>',
    '<input type="image" src="https://input.example/a.png">',
    '<svg width="9" height="9"><image href="https://svg.example/a.png" width="9" height="9"/></svg>',
    'After.',
  ].join('\n\n'));
  await expect(reader.text()).toContainText('After.');
  await page.getByText('Click me').click();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as { ran?: string }).ran)).toBeUndefined();
  expect(reader.outside.filter((host) => host.endsWith('.example'))).toEqual([]);
});

test('a document of an unknown type is refused, and the library stays usable', async ({ page, reader }) => {
  await page.goto('/');
  await page.setInputFiles('input[type="file"]', { name: 'song.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3') });
  await expect(reader.problem()).toContainText(/supported/i);
  await reader.open('plain.txt', 'Still here.');
  await expect(reader.text()).toContainText('Still here.');
});

test('a mark on a document that was deleted elsewhere is refused, not shown as saved', async ({ page, reader }) => {
  const name = await reader.open('gone.md', 'Knead it well and wait.');
  const other = await page.context().newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await other.goto(page.url());
  await other.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(other.getByRole('heading', { name: 'SlimX Reader' })).toBeVisible();
  await expect(other.getByText(name)).toHaveCount(0);

  await reader.select('Knead it well');
  await reader.highlight();
  await expect(reader.problem()).toContainText('Could not save');
  await expect(reader.textMarks()).toHaveCount(0);
});

test('Ask is the first panel, and says why it cannot answer before the document is indexed', async ({ page, reader }) => {
  test.skip(test.info().project.name === 'browser', 'The browser edition indexes by itself.');
  await reader.open('ask.txt', 'Knead it well.');
  await expect(page.getByRole('tab', { name: 'Ask' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Index this document to ask questions')).toBeVisible();
});

test('reading a PDF asks nothing of the outside world', async ({ page, reader }) => {
  await reader.open('quiet.pdf', pdf([['The oven heats the bread slowly.']]));
  await reader.words('heats the bread', 1);
  await page.waitForTimeout(500);
  // The browser edition fetches its search model once. That is the only address it may use.
  expect(reader.outside.filter((host) => test.info().project.name !== 'browser' || host !== 'huggingface.co')).toEqual([]);
});
