// Why a document could not be read, in words a member can act on.

export type LoadError = {
  code: string;
  message: string;
  recovery?: string;
  detail?: string;
  status?: number;
  retryable: boolean;
};

/** A failed read of document bytes. `status` is the HTTP status, when there was an answer. */
export class ReadFailure extends Error {
  readonly status?: number;
  readonly code?: string;
  constructor(message: string, info: { status?: number; code?: string } = {}) {
    super(message);
    this.name = 'ReadFailure';
    this.status = info.status;
    this.code = info.code;
  }
}

/** A refusal is an answer: only a missing answer, a timeout, a busy or a failing server is retried. */
export function isTransient(failure: unknown): boolean {
  if (!(failure instanceof ReadFailure) || failure.code === 'changed') return false;
  const status = failure.status ?? 0;
  return status < 400 || status === 408 || status === 429 || status >= 500;
}

export function classifyPdfLoadError(failure: unknown): LoadError {
  const { name = '', message = '', status, code } = (failure ?? {}) as Partial<ReadFailure>;
  const detail = [name, message].filter(Boolean).join(': ');
  const error = (kind: string, text: string, recovery: string, retryable = false): LoadError => ({
    code: kind,
    message: text,
    recovery,
    detail,
    status: status || undefined,
    retryable,
  });

  if (code === 'changed') {
    return error('changed', 'This document has changed since it was opened.', 'Open it again to read the new version.');
  }
  if (/password/i.test(name) || /password/i.test(message)) {
    return error('pdf_password_required', 'This PDF is password-protected.', 'Remove the password and open it again.');
  }
  if (/InvalidPDF|FormatError/i.test(name) || /invalid pdf/i.test(message)) {
    return error('pdf_invalid', 'This file could not be read as a PDF.', 'This file does not look like a valid PDF.');
  }
  if (status === 401 || status === 403) {
    return error('access_denied', 'You do not have access to this document.', 'Sign in again, or check that you may open it.');
  }
  if (status === 404 || status === 410 || /MissingPDF/i.test(name)) {
    return error('document_not_found', 'The document file could not be found in storage.', 'The file may have been removed.');
  }
  if (status === 413) {
    return error('file_too_large', 'The PDF is larger than the current size limit.', 'Open a smaller copy.');
  }
  if (/worker/i.test(message)) {
    return error('pdf_worker_failed', 'The PDF viewer could not load its worker.', 'Reload the page.', true);
  }
  if (/timed? ?out/i.test(message) || status === 408) {
    return error('timeout', 'The PDF took too long to load.', 'Try again.', true);
  }
  if (failure instanceof ReadFailure || /fetch|network|UnexpectedResponse/i.test(detail)) {
    return error('network_failed', 'The PDF could not be fetched from the server.', 'Check your connection and try again.', true);
  }
  return error('unknown', 'Could not display this PDF.', 'Try again.', true);
}
