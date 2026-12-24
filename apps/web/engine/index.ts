// The viewing engine of SlimX Reader: one for the standalone app, the browser edition and the plugin.
// It draws documents and saved marks, and reports what is selected. It knows no API and stores nothing.
//
// Ported from SlimX-AI ControlRoom (see NOTICE): the selection, word cache, colour, thumbnail and mark
// modules. The page column, byte source, worker start and text drawing are written for this engine.

export { PdfViewer, type PdfView, type PdfViewerHandle } from './PdfViewer';
export { TextDocument } from './TextDocument';
export { PLAIN_TEXT, type ImageOptions, type TextKind, type TextOptions } from './textDocument';
export { Toolbar, type Control, type OnControl } from './Toolbar';
export { readSelection, watchSelection, type SelectionReading, type TextSelection } from './selection';
export { HIGHLIGHT_COLORS, highlightColor, type HighlightColorKey } from './highlightColors';
export { classifyPdfLoadError, ReadFailure, type LoadError } from './loadErrors';
export { connectPdfWorker, setPdfWorker, type PdfWorkerHandle } from './pdfjs';
export { blobSource, urlSource, type ByteSource } from './pdfSource';
export { elementScrollView, land, revealDelta, type Align, type Band, type ScrollView } from './scrollView';
export type { FocusResult, FocusTarget, PdfPages } from './PdfPages';
export type { DocumentLink } from './markdownLinks';
export {
  MARKS_PAINTED_EVENT,
  MARK_ATTRIBUTE,
  MARK_KINDS,
  flash,
  markElements,
  marksAt,
  marksOf,
  type Box,
  type Mark,
  type MarkKind,
  type MarkRef,
  type PageRect,
} from './marks';
