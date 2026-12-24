import { expect, it } from 'vitest';
import { parseCsv } from './csv';

it.each([
  ['plain rows', 'a,b\n1,2\n', [['a', 'b'], ['1', '2']]],
  ['commas, quotes and line breaks in quotes', '"a,b","say ""hi""","two\nlines"', [['a,b', 'say "hi"', 'two\nlines']]],
  ['Windows line ends and empty fields', 'a,,\r\n,b,', [['a', '', ''], ['', 'b', '']]],
  ['nothing', '', []],
])('reads %s', (_name, text, rows) => {
  expect(parseCsv(text)).toEqual(rows);
});
