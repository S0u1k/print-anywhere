import fs from 'fs';

export interface DocumentMetadata {
  isValid: boolean;
  pageCount: number;
  format: 'PDF' | 'IMAGE' | 'UNKNOWN';
  mimeType: string;
  error?: string;
}

/**
 * Analyzes uploaded documents (PDF, JPG, PNG) and extracts safe page counts
 * without requiring native heavy binaries.
 */
export function analyzeDocument(filePath: string, originalMime: string, originalName: string): DocumentMetadata {
  try {
    if (!fs.existsSync(filePath)) {
      return { isValid: false, pageCount: 0, format: 'UNKNOWN', mimeType: originalMime, error: 'File does not exist' };
    }

    const lowerName = originalName.toLowerCase();
    const isPdf = originalMime === 'application/pdf' || lowerName.endsWith('.pdf');
    const isImage =
      originalMime.startsWith('image/') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');

    if (isImage) {
      return {
        isValid: true,
        pageCount: 1,
        format: 'IMAGE',
        mimeType: originalMime || (lowerName.endsWith('.png') ? 'image/png' : 'image/jpeg'),
      };
    }

    if (isPdf) {
      const buffer = fs.readFileSync(filePath);
      // Verify magic bytes %PDF-
      const header = buffer.toString('utf-8', 0, 5);
      if (header !== '%PDF-') {
        return {
          isValid: false,
          pageCount: 0,
          format: 'PDF',
          mimeType: 'application/pdf',
          error: 'Invalid PDF magic bytes (%PDF- not found)',
        };
      }

      // Fast scan for /Type /Page (excluding /Pages)
      const content = buffer.toString('binary');
      const pageMatches = content.match(/\/Type\s*\/Page\b(?!\s*s)/g);
      let pageCount = pageMatches ? pageMatches.length : 0;

      // Fallback: check /Count
      if (pageCount === 0) {
        const countMatch = content.match(/\/Count\s+(\d+)/);
        if (countMatch && countMatch[1]) {
          pageCount = parseInt(countMatch[1], 10);
        }
      }

      // Default safe fallback for single page or uncompressed root
      if (pageCount <= 0) {
        pageCount = 1;
      }

      return {
        isValid: true,
        pageCount,
        format: 'PDF',
        mimeType: 'application/pdf',
      };
    }

    return {
      isValid: false,
      pageCount: 0,
      format: 'UNKNOWN',
      mimeType: originalMime,
      error: 'Unsupported file format. Supported formats are PDF, JPG, JPEG, PNG.',
    };
  } catch (err: any) {
    return {
      isValid: false,
      pageCount: 1,
      format: 'UNKNOWN',
      mimeType: originalMime,
      error: err.message || 'Failed to inspect document',
    };
  }
}
