import { Capacitor } from '@capacitor/core';
import { normalizePickedImageFiles } from './mediaPick';
import { IosPasteboardPluginMissingError, readIosPasteboardImageFile } from './iosPasteboardImage';

const IMAGE_CLIPBOARD_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/png',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/tiff',
];

/** Compact representations. Read these before a full-resolution PNG. */
const COMPACT_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/webp']);

/**
 * Stop once a heavy representation is already small enough to upload.
 * Avoids materializing iOS Safari's multi‑10MB PNG when HEIC/GIF is also offered.
 */
const COMPACT_ENOUGH_BYTES = 8 * 1024 * 1024;
const IMAGE_URL_EXT = /\.(jpe?g|png|webp|gif|heic|heif)(\?|#|$)/i;

export class ClipboardImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClipboardImageError';
  }
}

/** True when Async Clipboard read with image types is likely available. */
export function isClipboardImagePasteAvailable(): boolean {
  if (typeof navigator === 'undefined') return false;
  // iOS native can fall back to UIPasteboard even when web clipboard.read is missing.
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') return true;
  const { clipboard } = navigator;
  if (!clipboard || typeof clipboard.read !== 'function') return false;
  return typeof ClipboardItem !== 'undefined';
}

function extForMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m === 'image/png') return 'png';
  if (m === 'image/webp') return 'webp';
  if (m === 'image/gif') return 'gif';
  if (m === 'image/heic' || m === 'image/heif') return 'heic';
  return 'jpg';
}

async function blobToImageFile(blob: Blob, mimeHint?: string): Promise<File> {
  const mime = blob.type && blob.type.startsWith('image/') ? blob.type : mimeHint || 'image/png';
  const ext = extForMime(mime);
  const file = new File([blob], `pasted-${Date.now()}.${ext}`, { type: mime });
  const normalized = normalizePickedImageFiles([file]);
  const out = normalized[0];
  if (!out) {
    throw new ClipboardImageError('Clipboard mein koi image nahi — pehle image copy karein');
  }
  return out;
}

function imageTypesOnItem(item: ClipboardItem): string[] {
  const fromKnown = IMAGE_CLIPBOARD_TYPES.filter((type) => item.types.includes(type));
  const fromAny = item.types.filter((type) => type.toLowerCase().startsWith('image/'));
  return [...new Set([...fromKnown, ...fromAny])];
}

function heavyTypeRank(type: string): number {
  const t = type.toLowerCase();
  if (t === 'image/heic' || t === 'image/heif') return 0;
  if (t === 'image/gif') return 1;
  if (t === 'image/png') return 2;
  if (t === 'image/tiff' || t === 'image/tif') return 3;
  if (t === 'image/bmp' || t === 'image/x-ms-bmp') return 4;
  return 5;
}

async function readBlob(item: ClipboardItem, type: string): Promise<Blob | null> {
  try {
    const blob = await item.getType(type);
    if (blob && blob.size > 0) return blob;
  } catch {
    /* try next type */
  }
  return null;
}

function smallestBlob(blobs: { blob: Blob; type: string }[]): { blob: Blob; type: string } {
  return blobs.reduce((best, next) => (next.blob.size < best.blob.size ? next : best));
}

/**
 * iOS Safari often exposes the same photo as a multi‑10MB PNG plus a smaller
 * JPEG/HEIC. Prefer the compact type and do not materialize the PNG when a
 * smaller representation is already in hand.
 */
async function readImageFromClipboardItems(items: ClipboardItem[]): Promise<File | null> {
  let best: { blob: Blob; type: string } | null = null;

  for (const item of items) {
    const types = imageTypesOnItem(item);
    const compactTypes = types.filter((type) => COMPACT_IMAGE_TYPES.has(type.toLowerCase()));
    const heavyTypes = types
      .filter((type) => !COMPACT_IMAGE_TYPES.has(type.toLowerCase()))
      .sort((a, b) => heavyTypeRank(a) - heavyTypeRank(b));

    const compactBlobs: { blob: Blob; type: string }[] = [];
    for (const type of compactTypes) {
      const blob = await readBlob(item, type);
      if (blob) compactBlobs.push({ blob, type: blob.type || type });
    }

    let chosen: { blob: Blob; type: string } | null = compactBlobs.length ? smallestBlob(compactBlobs) : null;

    if (!chosen) {
      for (const type of heavyTypes) {
        const blob = await readBlob(item, type);
        if (!blob) continue;
        const next = { blob, type: blob.type || type };
        if (!chosen || next.blob.size < chosen.blob.size) chosen = next;
        if (chosen.blob.size <= COMPACT_ENOUGH_BYTES) break;
      }
    }

    if (chosen && (!best || chosen.blob.size < best.blob.size)) best = chosen;
  }

  if (!best) return null;
  return blobToImageFile(best.blob, best.type);
}

function looksLikeImageUrl(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return IMAGE_URL_EXT.test(url.pathname);
  } catch {
    return false;
  }
}

async function readImageFromClipboardUrl(url: string): Promise<File | null> {
  try {
    const response = await fetch(url.trim());
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/') && blob.size === 0) return null;
    return blobToImageFile(blob, blob.type || 'image/jpeg');
  } catch {
    return null;
  }
}

async function readTextFromClipboardItems(items: ClipboardItem[]): Promise<string | null> {
  for (const item of items) {
    if (!item.types.includes('text/plain')) continue;
    const blob = await item.getType('text/plain');
    const text = await blob.text();
    if (text.trim()) return text.trim();
  }
  return null;
}

function itemHasImageMimeType(item: ClipboardItem): boolean {
  return imageTypesOnItem(item).length > 0;
}

async function clipboardItemsHavePasteableImage(items: ClipboardItem[]): Promise<boolean> {
  if (!items.length) return false;
  for (const item of items) {
    if (itemHasImageMimeType(item)) return true;
  }
  const text = await readTextFromClipboardItems(items);
  return !!(text && looksLikeImageUrl(text));
}

/** True when clipboard currently holds a pasteable image (requires recent user gesture). */
export async function hasClipboardPasteableImage(): Promise<boolean> {
  if (!isClipboardImagePasteAvailable()) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
      const items = await navigator.clipboard.read();
      if (await clipboardItemsHavePasteableImage(items)) return true;
    }
  } catch {
    /* fall through */
  }
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
    const native = await readIosPasteboardImageFile();
    return Boolean(native);
  }
  return false;
}

function isCompactImageType(type: string): boolean {
  return (
    type === 'image/jpeg' ||
    type === 'image/jpg' ||
    type === 'image/webp' ||
    type === 'image/heic' ||
    type === 'image/heif'
  );
}

function isHeavyImageType(type: string): boolean {
  return type === 'image/png' || type === 'image/tiff' || type === 'image/tif' || type === 'image/bmp';
}

/**
 * iOS paste can offer one photo as a huge PNG plus a smaller JPEG/HEIC.
 * Drop only that bloated heavy twin. Several files of the same type (a real
 * multi-file paste) are left intact.
 */
export function preferCompactPasteFiles(files: File[]): File[] {
  if (files.length <= 1) return files;
  const types = files.map((file) => (file.type || '').toLowerCase());
  if (new Set(types).size !== files.length) return files;

  const compacts = files.filter((file) => isCompactImageType((file.type || '').toLowerCase()));
  const heavies = files.filter((file) => isHeavyImageType((file.type || '').toLowerCase()));
  if (!compacts.length || !heavies.length) return files;

  const smallestCompact = compacts.reduce((best, file) => (file.size < best.size ? file : best));
  const heavyIsBloated = heavies.some(
    (file) => file.size >= smallestCompact.size * 2 && file.size > COMPACT_ENOUGH_BYTES,
  );
  if (!heavyIsBloated) return files;
  return [smallestCompact];
}

/** Extract image files from a native paste event (desktop Ctrl+V / some mobile keyboards). */
export function filesFromPasteEvent(event: ClipboardEvent): File[] {
  const out: File[] = [];
  const items = event.clipboardData?.items;
  if (!items) return out;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind !== 'file') continue;
    const type = (item.type || '').toLowerCase();
    if (!type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (file && file.size > 0) out.push(file);
  }
  return preferCompactPasteFiles(out);
}

const EMPTY_CLIPBOARD_MSG =
  'Clipboard mein koi image nahi — Photos se Copy ke baad dobara try karein, ya Gallery use karein';

async function readFromWebClipboard(): Promise<File | null> {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    return null;
  }

  let items: ClipboardItem[];
  try {
    items = await navigator.clipboard.read();
  } catch {
    return null;
  }

  if (!items.length) return null;

  const imageFile = await readImageFromClipboardItems(items);
  if (imageFile) return imageFile;

  const text = await readTextFromClipboardItems(items);
  if (text && looksLikeImageUrl(text)) {
    return readImageFromClipboardUrl(text);
  }

  return null;
}

/** Read a copied image from the system clipboard and return it as a File. */
export async function readClipboardImageFile(): Promise<File> {
  if (!isClipboardImagePasteAvailable()) {
    throw new ClipboardImageError('Is device par paste abhi support nahi — Gallery use karein');
  }

  const fromWeb = await readFromWebClipboard();
  if (fromWeb) return fromWeb;

  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios') {
    try {
      const fromNative = await readIosPasteboardImageFile();
      if (fromNative) {
        const normalized = normalizePickedImageFiles([fromNative]);
        if (normalized[0]) return normalized[0];
      }
    } catch (err) {
      if (err instanceof IosPasteboardPluginMissingError) {
        throw new ClipboardImageError(err.message);
      }
      throw err;
    }
  }

  throw new ClipboardImageError(EMPTY_CLIPBOARD_MSG);
}
