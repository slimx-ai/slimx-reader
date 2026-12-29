import type {
  Align,
  Box,
  Control,
  LoadError,
  Mark,
  MarkKind,
  MarkRef,
  PageRect,
  TextKind,
} from '@engine';

// Reader protocol, version 1: every message between a host page and the Reader's locked frame.
// docs/plugin.md explains how to use it. The Reader draws and reports; the host decides and saves.

export const PLUGIN_ID = 'slimx.reader';
export const API_VERSION = 1;
export const CONNECT = 'slimx.reader.connect';

/** The host's first and only window message. It carries one MessagePort for everything else. */
export type Connect = { type: typeof CONNECT; apiVersion: typeof API_VERSION; sessionId: string };
export type Envelope = { apiVersion: typeof API_VERSION; sessionId: string; type: string; payload: unknown };

/** The host's name for the open document. Random: never an id of the host's own data. */
type Keyed = { documentKey: string };

// ── Host → Reader ──────────────────────────────────────────────────────────────────────────────

export type ThemeColors = Partial<Record<(typeof THEME_COLORS)[number], string>>;
export type DocumentPayload = Keyed & {
  title: string;
  kind: 'pdf' | TextKind;
  /** PDF. A new `length` or `version` opens the file again; otherwise it stays as it is. */
  bytes?: { length: number; version?: string };
  /** Every other kind. */
  text?: string;
  /** Who scrolls: the frame, or the page around it. */
  scroll: 'reader' | 'host';
  /** Who draws the toolbar. */
  bar: 'reader' | 'host';
  preferences: { sidebarOpen?: boolean };
  /** Images from other servers: shown at once, or behind a button. */
  images: 'ask' | 'load';
  theme?: { scheme: 'light' | 'dark'; colors: ThemeColors };
};

export type HostMessages = {
  document: DocumentPayload;
  marks: Keyed & { revision: number; items: Mark[] };
  viewport: Keyed & { top: number; height: number };
  focus: Keyed & { token: string; mark?: MarkRef; page?: number };
  control: Keyed & { id: string; value?: string; zoomId?: number };
  'selection.clear': Keyed;
  result: { requestId: string } & ({ ok: true; data: unknown } | { ok: false; message: string; code?: string; status?: number });
};
export type HostMessage = { [T in keyof HostMessages]: { type: T; payload: HostMessages[T] } }[keyof HostMessages];

// ── Reader → Host ──────────────────────────────────────────────────────────────────────────────

export type ReaderMessages = {
  ready: { version: string };
  view: Keyed & {
    state: 'loading' | 'ready' | 'error';
    page?: number;
    pages?: number;
    controls: Control[];
    error?: LoadError;
    /** False when the browser refused the PDF worker, and pages are drawn on the frame's own thread. */
    worker?: boolean;
  };
  layout: Keyed & {
    zoom?: { zoomId: number; sheets: [number, number, number, number][] };
    width: number;
    height: number;
    direction: 'ltr' | 'rtl';
    pane: Box;
    blocks: Array<{ id: string } & Box>;
    marks: Array<MarkRef & { block?: string; rects: Box[] }>;
    revision: number;
  };
  selection: Keyed &
    (
      | { quote: string; start: number; end: number; page?: number; rects?: PageRect[]; box: Box }
      | { empty: true; reason?: 'pages' }
    );
  activate: Keyed & { marks: MarkRef[]; box: Box };
  reveal: Keyed & { top: number; height: number; block: Align; smooth: boolean; zoomId?: number; navigation?: true };
  focused: Keyed & { token: string; outcome: 'shown' | 'ambiguous' | 'unavailable' | 'no-page'; page?: number; pages?: number };
  press: Keyed;
  key: Keyed & { key: 'Escape' };
  request: Keyed & { requestId: string } & ActionRequest;
};

export type Actions = {
  'bytes.read': { args: { start: number; end: number }; data: { bytes: ArrayBuffer } };
  'preferences.write': { args: { sidebarOpen: boolean }; data: unknown };
  'link.open': { args: { href: string }; data: unknown };
  'image.read': { args: { src: string }; data: { bytes: ArrayBuffer; type: string } };
};
export type ActionRequest = { [A in keyof Actions]: { action: A; args: Actions[A]['args'] } }[keyof Actions];

// ── Reading what the host sends ────────────────────────────────────────────────────────────────

export const THEME_COLORS = [
  'text', 'muted', 'surface', 'surface-soft', 'surface-hover', 'line', 'line-strong',
  'accent', 'accent-strong', 'accent-soft', 'danger', 'info',
] as const;

const KINDS: ReadonlyArray<DocumentPayload['kind']> = ['pdf', 'markdown', 'text', 'html', 'csv'];
const MARKS: readonly MarkKind[] = ['highlight', 'comment', 'question', 'task'];
const COLOR = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/deg-]+\))$/i;

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const missing = (value: unknown): value is null | undefined => value === undefined || value === null;
const isOneOf = <T,>(values: readonly T[], value: unknown): value is T => values.includes(value as T);

function isRef(value: unknown): value is MarkRef {
  return isObject(value) && isText(value.id) && value.id !== '' && !/\s/.test(value.id) && isOneOf(MARKS, value.kind);
}

function isPageRect(value: unknown): value is PageRect {
  return isObject(value) && isCount(value.page) && [value.x, value.y, value.width, value.height].every(isNumber);
}

function isMark(value: unknown): value is Mark {
  if (!isRef(value)) return false;
  const mark = value as unknown as Fields;
  const { pdf } = mark;
  return (
    isText(mark.quote) &&
    [mark.start, mark.end].every((offset) => missing(offset) || isCount(offset)) &&
    [mark.color, mark.tooltip].every((text) => missing(text) || isText(text)) &&
    (missing(pdf) ||
      (isObject(pdf) && isCount(pdf.pageStart) && isCount(pdf.pageEnd) && Array.isArray(pdf.rects) && pdf.rects.every(isPageRect)))
  );
}

function isDocument(value: Fields): boolean {
  const { kind, bytes, text, theme } = value;
  return (
    isText(value.title) &&
    isOneOf(KINDS, kind) &&
    (kind === 'pdf'
      ? isObject(bytes) && isCount(bytes.length) && bytes.length > 0 && (missing(bytes.version) || isText(bytes.version))
      : isText(text)) &&
    isOneOf(['reader', 'host'], value.scroll) &&
    isOneOf(['reader', 'host'], value.bar) &&
    isOneOf(['ask', 'load'], value.images) &&
    isObject(value.preferences) &&
    isOneOf([undefined, true, false], value.preferences.sidebarOpen) &&
    (theme === undefined || (isObject(theme) && isOneOf(['light', 'dark'], theme.scheme) && isObject(theme.colors)))
  );
}

const CHECKS: { [T in keyof HostMessages]: (payload: Fields) => boolean } = {
  document: isDocument,
  marks: (payload) => isCount(payload.revision) && Array.isArray(payload.items),
  viewport: (payload) => isNumber(payload.top) && isNumber(payload.height),
  focus: (payload) =>
    isText(payload.token) &&
    (payload.mark === undefined || isRef(payload.mark)) &&
    (payload.page === undefined || isNumber(payload.page)) &&
    (payload.mark !== undefined || payload.page !== undefined),
  control: (payload) =>
    isText(payload.id) &&
    (payload.value === undefined || isText(payload.value)) &&
    (payload.zoomId === undefined ||
      (isCount(payload.zoomId) && payload.zoomId > 0 && isOneOf(['zoom-in', 'zoom-out', 'zoom-reset'], payload.id))),
  'selection.clear': () => true,
  result: (payload) => isText(payload.requestId) && typeof payload.ok === 'boolean' && (payload.ok || isText(payload.message)),
};

/** `problem` names what was wrong. It can come with a message: one bad mark does not take the others along. */
export type Parsed = { message: HostMessage; problem?: string } | { message?: undefined; problem: string } | null;

/**
 * One message of this session, or null for one that is not for us. One wrong field drops the whole
 * message, or the whole mark: a half-understood one could be drawn in the wrong place.
 */
export function parseHostMessage(value: unknown, sessionId: string): Parsed {
  if (!isObject(value) || value.apiVersion !== API_VERSION || value.sessionId !== sessionId) return null;
  const { type, payload } = value;
  if (!isText(type) || !Object.hasOwn(CHECKS, type)) return null;
  const known = type as keyof HostMessages;
  const keyed = known === 'result' || (isObject(payload) && isText(payload.documentKey) && /^[\w-]{8,64}$/.test(payload.documentKey));
  if (!isObject(payload) || !keyed || !CHECKS[known](payload)) return { problem: known };
  if (known === 'marks') {
    const items = (payload.items as unknown[]).filter(isMark);
    const message = { type: known, payload: { ...payload, items } } as unknown as HostMessage;
    return items.length === (payload.items as unknown[]).length ? { message } : { message, problem: 'mark' };
  }
  return { message: { type: known, payload } as unknown as HostMessage };
}

export function isConnect(value: unknown): value is Connect {
  return isObject(value) && value.type === CONNECT && value.apiVersion === API_VERSION && isText(value.sessionId);
}

export function themeColor(value: string | undefined): string | null {
  return value !== undefined && COLOR.test(value.trim()) ? value.trim() : null;
}
