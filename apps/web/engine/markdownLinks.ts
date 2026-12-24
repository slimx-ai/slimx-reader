// What a link in a document means. The engine follows only links inside the same document; every
// other link is given to the host, because a relative address belongs to the document, not to the
// page that shows it.

export type LinkKind = 'external' | 'anchor' | 'route' | 'document';
export type DocumentLink = {
  kind: LinkKind;
  /** As written in the document. */
  href: string;
  /** For `document`: the path without `.`, `..`, query and fragment. */
  path: string;
  /** The fragment without `#`, for `anchor` and `document`. */
  hash: string;
};

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function normalizePath(value: string): string {
  const out: string[] = [];
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') out.pop();
    else out.push(segment);
  }
  return out.join('/');
}

export function classifyLink(rawHref: string): DocumentLink {
  const href = (rawHref ?? '').trim();
  if (!href || href.startsWith('#')) return { kind: 'anchor', href, path: '', hash: href.slice(1) };
  if (href.startsWith('//') || SCHEME.test(href)) return { kind: 'external', href, path: '', hash: '' };
  if (href.startsWith('/')) return { kind: 'route', href, path: '', hash: '' };
  const [address, ...fragment] = href.split('#');
  return { kind: 'document', href, path: normalizePath(address.split('?')[0]), hash: fragment.join('#') };
}
