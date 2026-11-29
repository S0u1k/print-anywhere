import { describe, it, expect } from 'vitest';
import {
  isImageFile,
  isPdfFile,
  isSupportedPrintFile,
  MAX_RELAY_FILE_SIZE_BYTES,
} from '../utils/documentFileUtils';

describe('Document & Photo File Validation Utilities', () => {
  it('accepts PDF documents and photo formats (JPG, JPEG, PNG, WEBP)', () => {
    expect(isPdfFile({ name: 'notes.pdf', type: 'application/pdf' })).toBe(true);
    expect(isImageFile({ name: 'photo.jpg', type: 'image/jpeg' })).toBe(true);
    expect(isImageFile({ name: 'scan.png', type: 'image/png' })).toBe(true);
    expect(isImageFile({ name: 'pic.webp', type: 'image/webp' })).toBe(true);

    expect(isSupportedPrintFile({ name: 'notes.pdf', type: 'application/pdf' })).toBe(true);
    expect(isSupportedPrintFile({ name: 'photo.JPEG', type: '' })).toBe(true);
    expect(isSupportedPrintFile({ name: 'diagram.png', type: '' })).toBe(true);
  });

  it('rejects unsupported executable or plain text formats', () => {
    expect(isSupportedPrintFile({ name: 'script.exe', type: 'application/octet-stream' })).toBe(false);
    expect(isSupportedPrintFile({ name: 'readme.txt', type: 'text/plain' })).toBe(false);
  });

  it('enforces Vercel Cloud Relay safe size ceiling under 4.5 MB', () => {
    expect(MAX_RELAY_FILE_SIZE_BYTES).toBeLessThanOrEqual(4.5 * 1024 * 1024);
    expect(MAX_RELAY_FILE_SIZE_BYTES).toBeGreaterThan(3 * 1024 * 1024);
  });
});
