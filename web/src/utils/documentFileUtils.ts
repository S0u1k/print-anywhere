/**
 * PocketPrint Bridge — Document & Photo Preparation Utilities
 * Supports PDF documents and JPG, PNG, WEBP images with automatic client-side
 * image compression so high-res smartphone photos fit cleanly inside Vercel's 4.5 MB limit.
 */

export const MAX_RELAY_FILE_SIZE_MB = 4.2;
export const MAX_RELAY_FILE_SIZE_BYTES = Math.floor(MAX_RELAY_FILE_SIZE_MB * 1024 * 1024);

const SUPPORTED_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
const SUPPORTED_IMAGE_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

export function isImageFile(file: File | { name?: string; type?: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return (
    SUPPORTED_IMAGE_MIMES.includes(mime) ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.png') ||
    name.endsWith('.webp')
  );
}

export function isPdfFile(file: File | { name?: string; type?: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

export function isSupportedPrintFile(file: File | { name?: string; type?: string }): boolean {
  const name = (file.name || '').toLowerCase();
  return isPdfFile(file) || isImageFile(file) || SUPPORTED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/**
 * Compresses large images cleanly using an HTML5 Canvas so smartphone photos (5-15 MB)
 * upload quickly without breaching Vercel's 4.5 MB serverless body limit.
 */
export async function prepareFileForUpload(file: File): Promise<{
  file: File;
  compressed: boolean;
  originalSize: number;
}> {
  const originalSize = file.size;

  if (!isImageFile(file) || file.size <= 3.5 * 1024 * 1024 || typeof document === 'undefined') {
    return { file, compressed: false, originalSize };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const MAX_DIM = 2480; // Crisp A4 @ 300 DPI equivalent
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ file, compressed: false, originalSize });
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const toJpegBlob = (quality: number): Promise<Blob | null> =>
          new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));

        let blob = await toJpegBlob(0.85);
        if (blob && blob.size > 3.5 * 1024 * 1024) {
          blob = await toJpegBlob(0.7);
        }
        if (blob && blob.size > 3.8 * 1024 * 1024) {
          blob = await toJpegBlob(0.55);
        }

        if (!blob) {
          resolve({ file, compressed: false, originalSize });
          return;
        }

        const baseName = file.name.replace(/\.[^/.]+$/, '');
        const compressedFile = new File([blob], `${baseName}.jpg`, {
          type: 'image/jpeg',
          lastModified: Date.now(),
        });

        resolve({
          file: compressedFile,
          compressed: compressedFile.size < originalSize,
          originalSize,
        });
      } catch {
        resolve({ file, compressed: false, originalSize });
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ file, compressed: false, originalSize });
    };

    img.src = objectUrl;
  });
}
