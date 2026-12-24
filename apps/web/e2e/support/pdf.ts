/** Builds small PDFs in memory, so the tests need no binary files and know what every page says. */
export type PdfOptions = {
  /** Entries of the outline: a title, the page it leads to, if any, and whether it stands below the entry before it. */
  outline?: [title: string, page: number | null, inside?: boolean][];
  /** Extra bytes in every page, for a file that is too large to arrive at once. */
  padding?: number;
  /** A JPEG 2000 image as hexadecimal text, drawn on every page. */
  image?: string;
  /** Marks the file as encrypted with a password that nobody knows. */
  locked?: boolean;
};

/** A line of text, or a text at a place of its own: points from the left, and the number of the line. */
export type Line = string | [left: number, line: number, text: string];

/** A page without lines has a drawing and no text, like a scan. */
export function pdf(pages: Line[][], { outline = [], padding = 0, image = '', locked = false }: PdfOptions = {}): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const [firstPage, firstContent] = [4, 4 + pages.length];
  const pageRef = (page: number) => `${firstPage + page - 1} 0 R`;
  const picture = firstContent + pages.length;
  const firstEntry = picture + 2;

  // All pages are listed at the start, so a reader needs only a page's own content to draw it.
  add(`<< /Type /Catalog /Pages 2 0 R ${outline.length ? `/Outlines ${firstEntry - 1} 0 R` : ''} >>`);
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => pageRef(i + 1)).join(' ')}] >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((_, i) =>
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${firstContent + i} 0 R /Resources << /Font << /F1 3 0 R >> /XObject << /Im ${picture} 0 R >> >> >>`));
  pages.forEach((lines) => {
    const text = lines.map((line, n) => (typeof line === 'string' ? ([72, n, line] as const) : line))
      .map(([left, n, words]) => `BT /F1 14 Tf ${left} ${720 - n * 28} Td (${words.replace(/[\\()]/g, '\\$&')}) Tj ET`);
    const content = [...(lines.length ? text : ['0.4 g 72 500 300 200 re f']), ...(image ? ['q 200 0 0 200 72 300 cm /Im Do Q'] : []), `%${'.'.repeat(padding)}`].join('\n');
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  add(`<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /Filter /JPXDecode /Length ${image.length / 2} >>\nstream\n${Buffer.from(image, 'hex').toString('latin1')}\nendstream`);
  const entry = (i: number) => `${firstEntry + i} 0 R`;
  const top = outline.flatMap(([, , inside], i) => (inside ? [] : [i]));
  const below = (i: number) => outline.flatMap(([, , inside], n) => (inside && n > i && !top.some((t) => t > i && t < n) ? [n] : []));
  const span = (list: number[]) => (list.length ? `/First ${entry(list[0])} /Last ${entry(list.at(-1)!)} /Count ${list.length}` : '');
  add(`<< /Type /Outlines ${span(top)} >>`);
  outline.forEach(([title, page, inside], i) => {
    const parent = inside ? top.filter((t) => t < i).at(-1)! : -1;
    const level = inside ? below(parent) : top;
    const at = level.indexOf(i);
    const link = (name: string, n?: number) => (n === undefined ? '' : `/${name} ${entry(n)}`);
    add(`<< /Title (${title}) /Parent ${entry(parent)} ${link('Prev', level[at - 1])} ${link('Next', level[at + 1])} ${inside ? '' : span(below(i))} ${page ? `/Dest [${pageRef(page)} /Fit]` : ''} >>`);
  });
  const secret = '5'.repeat(64);
  if (locked) add(`<< /Filter /Standard /V 1 /R 2 /P -4 /O <${secret}> /U <${secret}> >>`);

  let file = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = file.length;
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return `${String(at).padStart(10, '0')} 00000 n \n`;
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${locked ? `/Encrypt ${objects.length} 0 R /ID [<00> <00>]` : ''} >>\n`;
  return Buffer.from(`${file}startxref\n${table}\n%%EOF\n`, 'latin1');
}
