/**
 * Extract image/PDF files from a clipboard paste event for attachment drop zones.
 */
import type * as React from 'react';
import { RAW_IMAGE_PROCESS_CAP_BYTES } from '@/app/utils/imageCompression';

/** Keep aligned with MAX_FILE_SIZE_BYTES in uploadTransactionAttachments.ts. */
const DEFAULT_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

const DEFAULT_ACCEPT = /^(image\/(png|jpe?g|webp|gif)|application\/pdf)$/i;

export type PasteAttachmentOptions = {
  maxBytes?: number;
  /**
   * Images above `maxBytes` are still returned up to this cap so the caller can
   * compress them. PDFs stay on `maxBytes`. Omit to keep the historical reject.
   */
  imageRawCapBytes?: number;
  accept?: RegExp;
};

function isImageLike(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif|heic|heif|tiff?)$/i.test(file.name || '');
}

function isAcceptedFile(
  file: File,
  accept: RegExp,
  maxBytes: number,
  imageRawCapBytes?: number,
): boolean {
  if (file.size <= 0) return false;
  const ceiling =
    isImageLike(file) && imageRawCapBytes != null ? Math.max(maxBytes, imageRawCapBytes) : maxBytes;
  if (file.size > ceiling) return false;
  if (file.type && accept.test(file.type)) return true;
  // Some browsers omit type for clipboard PNGs
  const name = (file.name || '').toLowerCase();
  if (/\.(png|jpe?g|webp|gif|heic|heif|pdf)$/.test(name)) return true;
  const type = (file.type || '').toLowerCase();
  // iOS Photos copies HEIC. Treat it as an image wherever JPEG paste is allowed;
  // compression turns it into a JPEG when the browser can decode it.
  if ((type === 'image/heic' || type === 'image/heif') && accept.test('image/jpeg')) return true;
  if (!file.type && (file.name === 'image.png' || !file.name || file.name === 'blob')) return true;
  // Clipboard image item with empty type but image-like size
  if (!file.type && accept.test('image/png')) return true;
  return false;
}

export { RAW_IMAGE_PROCESS_CAP_BYTES };

/**
 * Collect File[] from ClipboardEvent. Prefer files list; also read image items.
 */
export function pasteAttachmentFilesFromEvent(
  e: ClipboardEvent | React.ClipboardEvent,
  opts?: PasteAttachmentOptions,
): File[] {
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const imageRawCapBytes = opts?.imageRawCapBytes;
  const accept = opts?.accept ?? DEFAULT_ACCEPT;
  const cd = e.clipboardData;
  if (!cd) return [];

  const out: File[] = [];
  const seen = new Set<string>();

  const push = (file: File | null | undefined) => {
    if (!file || !isAcceptedFile(file, accept, maxBytes, imageRawCapBytes)) return;
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(file);
  };

  if (cd.files?.length) {
    Array.from(cd.files).forEach((f) => push(f));
  }

  if (cd.items?.length) {
    for (const item of Array.from(cd.items)) {
      if (item.kind !== 'file') continue;
      push(item.getAsFile() ?? undefined);
    }
  }

  return out;
}

/** Prevent default when paste yields attachment files (caller should handle). */
export function handleAttachmentPaste(
  e: React.ClipboardEvent,
  onFiles: (files: File[]) => void,
  opts?: PasteAttachmentOptions,
): boolean {
  const files = pasteAttachmentFilesFromEvent(e, opts);
  if (!files.length) return false;
  e.preventDefault();
  e.stopPropagation();
  onFiles(files);
  return true;
}
