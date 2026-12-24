import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { parseCsv } from './csv';
import { classifyLink, type DocumentLink } from './markdownLinks';

// Draws every kind of document except PDF. The document comes from someone else, so its HTML is
// sanitized, and is prepared outside the page: an image must not be fetched before it was decided on.

export type TextKind = 'markdown' | 'text' | 'html' | 'csv';

export type TextOptions = {
  /** Markdown: a single line break in the source is a line break on screen. */
  breaks: boolean;
  /** Markdown: draw `$…$` and Mermaid fences. Both change the drawn text, which saved offsets count. */
  figures: boolean;
  images: ImageOptions;
};

export type ImageOptions = {
  /** Off-origin images load at once, or behind a button. */
  external: 'load' | 'ask';
  /** Fetch an image for the page. Without it the browser loads the address itself. */
  read?: (src: string) => Promise<Blob>;
};

export const PLAIN_TEXT: TextOptions = { breaks: false, figures: false, images: { external: 'ask' } };

/** Everything that can be drawn at once. */
export function structure(kind: TextKind, text: string, options: TextOptions): DocumentFragment {
  const fragment = kind === 'csv' ? table(text) : kind === 'text' ? plain(text) : parsed(kind, text, options);
  if (kind === 'markdown') headingIds(fragment);
  if (kind === 'markdown' || kind === 'html') {
    decorateLinks(fragment);
    prepareImages(fragment, options.images);
  }
  return fragment;
}

function plain(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const block = document.createElement('div');
  block.className = 'reader-pre';
  block.textContent = text;
  fragment.append(block);
  return fragment;
}

function table(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const element = document.createElement('table');
  const [head, ...rows] = parseCsv(text);
  const row = (cells: string[], tag: 'th' | 'td') => {
    const line = document.createElement('tr');
    for (const value of cells) {
      const cell = document.createElement(tag);
      cell.textContent = value;
      line.append(cell);
    }
    return line;
  };
  if (head) element.createTHead().append(row(head, 'th'));
  element.createTBody().append(...rows.map((cells) => row(cells, 'td')));
  fragment.append(element);
  return fragment;
}

// An open document must not reach another server by itself, and must not dress up as the Reader. So
// besides scripts it loses its styles, inline SVG, and every attribute that fetches an address.
const SAFE = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'iframe', 'object', 'embed', 'form', 'link', 'meta'],
  FORBID_ATTR: ['style', 'background', 'poster'],
};

function parsed(kind: 'markdown' | 'html', text: string, options: TextOptions): DocumentFragment {
  const html =
    kind === 'html' ? text : (marked.parse(text, { async: false, gfm: true, breaks: options.breaks }) as string);
  const template = document.createElement('template');
  template.innerHTML = DOMPurify.sanitize(html, SAFE);
  // Task lists keep their boxes; any other field, such as an image button, has no use here.
  template.content.querySelectorAll('input:not([type="checkbox"])').forEach((field) => field.remove());
  return template.content;
}

// ── Links ──────────────────────────────────────────────────────────────────────────────────────

function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-') || 'section';
}

function headingIds(root: ParentNode): void {
  const seen = new Map<string, number>();
  root.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    if (heading.id) return;
    const base = slugify(heading.textContent ?? '');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    heading.id = count ? `${base}-${count}` : base;
  });
}

function decorateLinks(root: ParentNode): void {
  root.querySelectorAll('a[href]').forEach((anchor) => {
    const link = classifyLink(anchor.getAttribute('href') ?? '');
    if (link.kind === 'document' && !anchor.getAttribute('title')) {
      anchor.setAttribute('title', `Open document: ${link.path}`);
    }
  });
}

/** The link that was clicked, as the document wrote it. */
export function linkAt(target: EventTarget | null): DocumentLink | null {
  const anchor = target instanceof Element ? target.closest('a[href], area[href]') : null;
  return anchor ? classifyLink(anchor.getAttribute('href') ?? '') : null;
}

export function anchorTarget(root: ParentNode, hash: string): HTMLElement | null {
  let id = hash;
  try {
    id = decodeURIComponent(hash);
  } catch {
    /* Not encoded. */
  }
  const byId = (value: string) => root.querySelector<HTMLElement>(`[id="${value.replace(/["\\]/g, '\\$&')}"]`);
  return byId(id) ?? byId(slugify(id));
}

// ── Images ─────────────────────────────────────────────────────────────────────────────────────

const PENDING = 'data-image-src';
const BUTTON = 'data-image-button';

function isExternal(src: string): boolean {
  try {
    return new URL(src, window.location.href).origin !== window.location.origin;
  } catch {
    return false;
  }
}

function prepareImages(root: ParentNode, options: ImageOptions): void {
  root.querySelectorAll('img').forEach((image) => {
    image.setAttribute('loading', 'lazy');
    image.setAttribute('decoding', 'async');
    // `srcset` and `<source>` would load an address that nobody decided on.
    image.removeAttribute('srcset');
    const src = image.getAttribute('src') ?? '';
    if (!src || src.startsWith('data:')) return;
    if (isExternal(src) && options.external === 'ask') {
      image.replaceWith(imageButton(src, `Load external image from ${hostOf(src)}`));
    } else if (options.read) {
      image.removeAttribute('src');
      image.setAttribute(PENDING, src);
    }
  });
  root.querySelectorAll('picture source, video, audio').forEach((element) => element.remove());
}

function hostOf(src: string): string {
  try {
    return new URL(src, window.location.href).hostname || src;
  } catch {
    return src;
  }
}

function imageButton(src: string, label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'external-image-placeholder';
  button.setAttribute(BUTTON, src);
  button.textContent = label;
  return button;
}

/** Fetch the images the browser may not load itself. Returns the addresses to release later. */
export function loadImages(root: ParentNode, options: ImageOptions, drawn: () => void): string[] {
  const addresses: string[] = [];
  root.querySelectorAll<HTMLImageElement>(`img[${PENDING}]`).forEach((image) => {
    void fill(image, image.getAttribute(PENDING)!, options, addresses, drawn);
  });
  return addresses;
}

async function fill(
  image: HTMLImageElement,
  src: string,
  options: ImageOptions,
  addresses: string[],
  drawn: () => void,
): Promise<void> {
  image.removeAttribute(PENDING);
  image.addEventListener('load', drawn, { once: true });
  if (!options.read) {
    image.src = src;
    return;
  }
  try {
    const address = URL.createObjectURL(await options.read(src));
    addresses.push(address);
    image.src = address;
  } catch {
    const button = imageButton(src, `Open image: ${image.alt || src}`);
    button.dataset.failed = '';
    image.replaceWith(button);
    drawn();
  }
}

/** A press on an image button: load it, or, when that failed before, open its address. */
export function pressImageButton(
  target: EventTarget | null,
  options: ImageOptions,
  addresses: string[],
  drawn: () => void,
): { open: string } | null {
  const button = target instanceof Element ? target.closest<HTMLElement>(`[${BUTTON}]`) : null;
  if (!button) return null;
  const src = button.getAttribute(BUTTON)!;
  if (button.dataset.failed != null) return { open: src };
  const image = document.createElement('img');
  button.replaceWith(image);
  void fill(image, src, options, addresses, drawn);
  return null;
}

// ── Code, math, diagrams ───────────────────────────────────────────────────────────────────────

/** The slower part of a Markdown document. Its libraries load only when the document needs them. */
export function hasFigures(root: HTMLElement, options: TextOptions): boolean {
  return Boolean(root.querySelector('pre code')) || (options.figures && /\$|\\\(|\\\[/.test(root.textContent ?? ''));
}

export async function drawFigures(root: HTMLElement, options: TextOptions, current: () => boolean): Promise<void> {
  const code = Array.from(root.querySelectorAll<HTMLElement>('pre code'));
  const diagrams = options.figures ? code.filter((block) => block.classList.contains('language-mermaid')) : [];
  const listings = code.filter((block) => !diagrams.includes(block));
  if (listings.length) {
    const hljs = (await import('highlight.js')).default;
    if (!current()) return;
    for (const block of listings) hljs.highlightElement(block);
  }
  if (options.figures && /\$|\\\(|\\\[/.test(root.textContent ?? '')) {
    const [{ default: renderMath }] = await Promise.all([
      import('katex/contrib/auto-render'),
      import('katex/dist/katex.min.css'),
    ]);
    if (!current()) return;
    renderMath(root, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '\\[', right: '\\]', display: true },
        { left: '\\(', right: '\\)', display: false },
        { left: '$', right: '$', display: false },
      ],
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
      throwOnError: false,
    });
  }
  if (diagrams.length) await drawDiagrams(diagrams, current);
}

async function drawDiagrams(blocks: HTMLElement[], current: () => boolean): Promise<void> {
  const mermaid = (await import('mermaid')).default;
  // Labels as SVG text: the sanitizer removes the HTML ones.
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false });
  for (const [index, block] of blocks.entries()) {
    if (!current()) return;
    const figure = document.createElement('div');
    figure.className = 'mermaid-diagram';
    try {
      // The id is part of the drawn text (in the SVG's own styles), so its length must stay the same.
      const { svg } = await mermaid.render(`mermaid-${Date.now()}-${index}`, block.textContent ?? '');
      figure.innerHTML = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });
    } catch (error) {
      figure.classList.add('mermaid-error');
      figure.textContent =
        error instanceof Error ? `Diagram error: ${error.message}` : 'Could not render diagram.';
    }
    if (!current()) return;
    (block.closest('pre') ?? block).replaceWith(figure);
  }
}
