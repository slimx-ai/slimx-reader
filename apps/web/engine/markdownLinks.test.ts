import { expect, it } from 'vitest';
import { classifyLink } from './markdownLinks';

it.each([
  ['https://example.org/a', 'external', ''],
  ['//example.org/a', 'external', ''],
  ['javascript:alert(1)', 'external', ''],
  ['#rest', 'anchor', ''],
  ['/settings', 'route', ''],
  ['./notes/../guide.md?x=1#rest', 'document', 'guide.md'],
  ['../../secret.md', 'document', 'secret.md'],
])('%s is a link of kind %s', (href, kind, path) => {
  expect(classifyLink(href)).toMatchObject({ kind, path, href });
});
