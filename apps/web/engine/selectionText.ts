const BLOCK_TAGS = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "DIV",
  "DL",
  "FIELDSET",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "MAIN",
  "NAV",
  "P",
  "PRE",
  "SECTION",
  "TABLE",
]);

const LIST_TAGS = new Set(["UL", "OL"]);

function appendNewline(parts: string[], count = 1) {
  if (!parts.length) {
    parts.push("\n".repeat(count));
    return;
  }
  const current = parts.join("");
  const trailing = current.match(/\n*$/)?.[0].length ?? 0;
  if (trailing < count) parts.push("\n".repeat(count - trailing));
}

function serializeChildren(node: Node, parts: string[]) {
  node.childNodes.forEach((child) => serializeNode(child, parts));
}

function serializeBlock(node: Node, parts: string[], trailingNewlines = 2) {
  const before = parts.join("");
  if (before && !before.endsWith("\n")) appendNewline(parts);
  serializeChildren(node, parts);
  appendNewline(parts, trailingNewlines);
}

function serializeNode(node: Node, parts: string[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    parts.push(node.textContent ?? "");
    return;
  }
  if (
    node.nodeType !== Node.ELEMENT_NODE &&
    node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
  ) {
    return;
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    serializeChildren(node, parts);
    return;
  }

  const element = node as HTMLElement;
  const tag = element.tagName;

  if (tag === "BR") {
    appendNewline(parts);
    return;
  }
  if (tag === "PRE") {
    const before = parts.join("");
    if (before && !before.endsWith("\n")) appendNewline(parts, 2);
    parts.push(element.textContent ?? "");
    appendNewline(parts, 2);
    return;
  }
  if (tag === "LI") {
    serializeChildren(node, parts);
    appendNewline(parts);
    return;
  }
  if (LIST_TAGS.has(tag)) {
    serializeBlock(node, parts, 2);
    return;
  }
  if (BLOCK_TAGS.has(tag)) {
    serializeBlock(node, parts, 2);
    return;
  }

  serializeChildren(node, parts);
}

function trimStructuralEdges(text: string): string {
  return text.replace(/^\n+/, "").replace(/\n+$/, "");
}

function closestElement(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE
    ? (node as Element)
    : node.parentElement;
}

function isCodeOnlyRange(range: Range): boolean {
  const startPre = closestElement(range.startContainer)?.closest("pre");
  const endPre = closestElement(range.endContainer)?.closest("pre");
  return Boolean(startPre && startPre === endPre);
}

export function rawTextFromRange(container: HTMLElement, range: Range): string {
  const text = container.textContent ?? "";
  const start = absoluteTextOffset(container, range.startContainer, range.startOffset);
  const end = absoluteTextOffset(container, range.endContainer, range.endOffset);
  if (start < 0 || end < 0 || end <= start) return "";
  return text.slice(start, end);
}

export function absoluteTextOffset(
  container: HTMLElement,
  targetNode: Node,
  targetOffset: number,
): number {
  let offset = 0;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);

  if (targetNode.nodeType === Node.TEXT_NODE) {
    let current = walker.nextNode();
    while (current) {
      if (current === targetNode) return offset + targetOffset;
      offset += current.textContent?.length || 0;
      current = walker.nextNode();
    }
    return -1;
  }

  if (targetNode.nodeType === Node.ELEMENT_NODE || targetNode.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    const childNodes = Array.from(targetNode.childNodes);
    const boundaryChild = childNodes[targetOffset] ?? null;
    let current = walker.nextNode();
    if (boundaryChild) {
      while (current) {
        if (current === boundaryChild) return offset;
        if (boundaryChild.contains?.(current)) return offset;
        offset += current.textContent?.length || 0;
        current = walker.nextNode();
      }
      return offset;
    }
    // No boundary child: the position sits at the END of targetNode. Bound the offset to targetNode's
    // OWN subtree — otherwise a selection that ends on an element boundary (common in a pdf.js text
    // layer) would sweep in every following node, e.g. the rest of the PDF. When targetNode is the
    // whole container this naturally accumulates everything (unchanged behavior).
    while (current) {
      if (
        targetNode.nodeType === Node.ELEMENT_NODE
        && !targetNode.contains(current)
        && Boolean(targetNode.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING)
      ) {
        return offset;
      }
      offset += current.textContent?.length || 0;
      current = walker.nextNode();
    }
    return offset;
  }

  return -1;
}

/**
 * Serializes a DOM selection from rendered markdown using document structure,
 * not browser selection text. Browsers may insert newlines when selection crosses
 * layout-created boxes; this keeps real markdown structure (paragraphs, lists,
 * <br>, and code-block newlines) while ignoring soft visual wrapping.
 */
export function selectedTextFromRange(range: Range): string {
  const fragment = range.cloneContents();
  const parts: string[] = [];
  serializeNode(fragment, parts);
  const serialized = parts.join("").replace(/\r\n?/g, "\n");
  return isCodeOnlyRange(range) ? serialized : trimStructuralEdges(serialized);
}
