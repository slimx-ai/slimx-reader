import { describe, expect, it } from 'vitest';
import { ApiError } from './api/http';
import { classifyUploadError, describeDocumentError } from './documentErrors';

describe('classifyUploadError', () => {
  it('flags a dropped fetch as a likely-size network failure', () => {
    const e = classifyUploadError(new TypeError('Failed to fetch'), 'big.pdf');
    expect(e.code).toBe('network_failed');
    expect(e.message).toContain('big.pdf');
  });

  it('maps a 413 to file_too_large', () => {
    const e = classifyUploadError(new ApiError('too big', { status: 413, code: 'file_too_large' }));
    expect(e.code).toBe('file_too_large');
  });

  it('maps a 415 to unsupported_type', () => {
    const e = classifyUploadError(
      new ApiError('nope', { status: 415, code: 'unsupported_type' }),
    );
    expect(e.code).toBe('unsupported_type');
  });

  it('describeDocumentError appends the recovery hint', () => {
    const e = classifyUploadError(new ApiError('too big', { status: 413, code: 'file_too_large' }));
    expect(describeDocumentError(e)).toContain(e.message);
    expect(describeDocumentError(e).length).toBeGreaterThan(e.message.length);
  });
});
