export interface CompressImageOptions {
  targetBytes?: number;
  maxDimension?: number;
  minQuality?: number;
}

export interface PrepareAttachmentFilesResult {
  files: File[];
  compressionMessages: string[];
  skippedMessages: string[];
}

const DEFAULT_TARGET_BYTES = 512 * 1024;
const DEFAULT_MAX_DIMENSION = 1920;
const DEFAULT_MIN_QUALITY = 0.55;
const QUALITY_STEPS = [0.85, 0.75, 0.65, DEFAULT_MIN_QUALITY];

/**
 * Refuse to decode raw images above this. iOS Safari clipboard PNGs of phone
 * photos are often 10–40MB; past that the decoded bitmap can kill the tab.
 * Gallery remains the fallback for anything larger.
 */
export const RAW_IMAGE_PROCESS_CAP_BYTES = 64 * 1024 * 1024;

/** Bytes above which we ask the decoder to downscale instead of full-decoding first. */
const SCALED_DECODE_MIN_BYTES = 8 * 1024 * 1024;

/**
 * iOS Safari refuses (or blanks) canvases above this. 4096×4096 is the
 * historical WebKit ceiling; stay inside it for every intermediate draw.
 */
const IOS_SAFE_MAX_SIDE = 4096;
const IOS_SAFE_CANVAS_AREA = 16_777_216;

type Raster = {
  width: number;
  height: number;
  source: CanvasImageSource;
  close: () => void;
};

function isCompressibleImage(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  return (
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/png' ||
    mime === 'image/webp' ||
    mime === 'image/gif' ||
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime.startsWith('image/')
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
  );
}

function plausiblePixelSize(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= 100_000 && height <= 100_000;
}

function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9) return null;
    if (i + 3 >= bytes.length) return null;
    const segmentLength = (bytes[i + 2] << 8) | bytes[i + 3];
    if (segmentLength < 2) return null;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (i + 8 >= bytes.length) return null;
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return plausiblePixelSize(width, height) ? { width, height } : null;
    }
    i += 2 + segmentLength;
  }
  return null;
}

/** PNG / JPEG pixel size from the file header, without decoding pixels. */
export function readImagePixelSizeFromBytes(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = readU32BE(bytes, 16);
    const height = readU32BE(bytes, 20);
    return plausiblePixelSize(width, height) ? { width, height } : null;
  }
  return readJpegSize(bytes);
}

export async function readImagePixelSize(file: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const head = new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer());
    return readImagePixelSizeFromBytes(head);
  } catch {
    return null;
  }
}

function isUnsafeCanvasSize(width: number, height: number): boolean {
  return width > IOS_SAFE_MAX_SIDE || height > IOS_SAFE_MAX_SIDE || width * height > IOS_SAFE_CANVAS_AREA;
}

function fitInside(width: number, height: number, maxSide: number): { width: number; height: number } {
  const max = Math.max(width, height, 1);
  if (max <= maxSide) {
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  }
  const scale = maxSide / max;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function fitInsideArea(
  width: number,
  height: number,
  maxSide: number,
  maxArea: number,
): { width: number; height: number } {
  let fitted = fitInside(width, height, maxSide);
  let guard = 0;
  while (fitted.width * fitted.height > maxArea && guard < 8) {
    guard += 1;
    const side = Math.max(1, Math.floor(Math.max(fitted.width, fitted.height) * 0.85));
    fitted = fitInside(fitted.width, fitted.height, side);
  }
  return fitted;
}

function offscreenCtor(): typeof OffscreenCanvas | undefined {
  const ctor = (globalThis as { OffscreenCanvas?: typeof OffscreenCanvas }).OffscreenCanvas;
  return typeof ctor === 'function' ? ctor : undefined;
}

function createBitmapFn(): typeof createImageBitmap | undefined {
  const fn = globalThis.createImageBitmap;
  return typeof fn === 'function' ? fn.bind(globalThis) : undefined;
}

function releaseCanvas(canvas: OffscreenCanvas | HTMLCanvasElement): void {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    /* already detached */
  }
}

function makeCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const Ctor = offscreenCtor();
  if (Ctor) {
    try {
      return new Ctor(w, h);
    } catch {
      /* fall through to HTML canvas */
    }
  }
  const doc = globalThis.document;
  if (!doc) return null;
  const el = doc.createElement('canvas');
  el.width = w;
  el.height = h;
  return el;
}

function drawToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement | null {
  try {
    const canvas = makeCanvas(width, height);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
    if (!ctx) {
      releaseCanvas(canvas);
      return null;
    }
    ctx.drawImage(source, 0, 0, width, height);
    return canvas;
  } catch {
    return null;
  }
}

function rasterFromBitmap(bitmap: ImageBitmap): Raster {
  return {
    width: bitmap.width,
    height: bitmap.height,
    source: bitmap,
    close() {
      try {
        bitmap.close();
      } catch {
        /* already closed */
      }
    },
  };
}

function rasterFromCanvas(canvas: OffscreenCanvas | HTMLCanvasElement): Raster {
  return {
    width: canvas.width,
    height: canvas.height,
    source: canvas,
    close() {
      releaseCanvas(canvas);
    },
  };
}

/**
 * Halve onto a canvas that fits iOS limits before the final encode.
 * Images that already fit (typical gallery JPEGs, ~12MP) are returned as-is
 * so the single draw to maxDimension stays the same.
 * Oversized clipboard bitmaps are halved until the last draw is at most 2:1,
 * which avoids the iOS Safari blank-canvas bug on large downscales.
 */
function ensureDrawable(raster: Raster, maxDimension: number): Raster {
  let current = raster;
  let stepped = false;
  for (let guard = 0; guard < 8; guard += 1) {
    const unsafe = isUnsafeCanvasSize(current.width, current.height);
    const tooSharp = stepped && Math.max(current.width, current.height) > maxDimension * 2;
    if (!unsafe && !tooSharp) break;

    let nextW = Math.max(1, Math.round(current.width / 2));
    let nextH = Math.max(1, Math.round(current.height / 2));
    if (isUnsafeCanvasSize(nextW, nextH)) {
      const fitted = fitInsideArea(nextW, nextH, IOS_SAFE_MAX_SIDE, IOS_SAFE_CANVAS_AREA);
      nextW = fitted.width;
      nextH = fitted.height;
    }
    if (nextW >= current.width && nextH >= current.height) break;

    const canvas = drawToCanvas(current.source, nextW, nextH);
    if (!canvas) break;
    const next = rasterFromCanvas(canvas);
    current.close();
    current = next;
    stepped = true;
  }
  return current;
}

async function tryCreateImageBitmap(file: Blob, opts?: ImageBitmapOptions): Promise<ImageBitmap | null> {
  const create = createBitmapFn();
  if (!create) return null;
  try {
    return opts ? await create(file, opts) : await create(file);
  } catch {
    return null;
  }
}

async function decodeScaledBitmap(
  file: Blob,
  maxDimension: number,
  header: { width: number; height: number } | null,
): Promise<ImageBitmap | null> {
  const targets = [maxDimension, 1280, 960, 640];
  for (const target of targets) {
    let opts: ImageBitmapOptions = {
      resizeWidth: target,
      resizeQuality: target >= maxDimension ? 'medium' : 'low',
    };
    if (header && header.width > 0 && header.height > 0) {
      const cap = Math.min(target, Math.max(header.width, header.height));
      const fitted = fitInside(header.width, header.height, cap);
      opts = {
        resizeWidth: fitted.width,
        resizeHeight: fitted.height,
        resizeQuality: fitted.width === header.width ? 'high' : opts.resizeQuality,
      };
    }
    const bitmap = await tryCreateImageBitmap(file, opts);
    if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
      // Some engines ignore resize and return a 1×1 or empty bitmap for a real photo.
      const tiny = bitmap.width * bitmap.height < 64;
      const sourceLooksBig =
        (header != null && header.width * header.height > 10_000) || file.size > 512 * 1024;
      if (!(tiny && sourceLooksBig)) return bitmap;
    }
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function loadHtmlImage(file: File): Promise<Raster> {
  return new Promise((resolve, reject) => {
    const ImageCtor = globalThis.Image;
    if (typeof ImageCtor !== 'function') {
      reject(new Error(`Failed to decode image: ${file.name}`));
      return;
    }
    const img = new ImageCtor();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        source: img,
        close() {},
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to decode image: ${file.name}`));
    };
    img.src = url;
  });
}

async function loadRaster(file: File, maxDimension: number): Promise<Raster> {
  const header = await readImagePixelSize(file);
  const hugePixels = header
    ? isUnsafeCanvasSize(header.width, header.height)
    : false;
  const largeBytes = file.size > SCALED_DECODE_MIN_BYTES;

  if (hugePixels || largeBytes) {
    const scaled = await decodeScaledBitmap(file, maxDimension, header);
    if (scaled) return ensureDrawable(rasterFromBitmap(scaled), maxDimension);
    // A full decode of a bitmap that cannot fit in an iOS canvas often kills the tab.
    if (hugePixels) {
      throw new Error(`Image is too large to open on this device: ${file.name}`);
    }
  }

  const full = await tryCreateImageBitmap(file);
  if (full && full.width > 0 && full.height > 0) {
    return ensureDrawable(rasterFromBitmap(full), maxDimension);
  }
  if (full) {
    try {
      full.close();
    } catch {
      /* ignore */
    }
  }

  return loadHtmlImage(file);
}

function blobFromHtmlCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number,
): Promise<Blob | null> {
  const doc = globalThis.document;
  if (!doc) return Promise.resolve(null);
  try {
    const html = doc.createElement('canvas');
    html.width = Math.max(1, Math.round(width));
    html.height = Math.max(1, Math.round(height));
    const ctx = html.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    ctx.drawImage(source, 0, 0, html.width, html.height);
    return new Promise((resolve) => {
      html.toBlob(
        (blob) => {
          html.width = 0;
          html.height = 0;
          resolve(blob && blob.size > 0 ? blob : null);
        },
        'image/jpeg',
        quality,
      );
    });
  } catch {
    return Promise.resolve(null);
  }
}

function canvasToJpegBlob(raster: Raster, width: number, height: number, quality: number): Promise<Blob | null> {
  const canvas = drawToCanvas(raster.source, width, height);
  if (!canvas) return Promise.resolve(null);

  const Ctor = offscreenCtor();
  if (Ctor && canvas instanceof Ctor) {
    return canvas
      .convertToBlob({ type: 'image/jpeg', quality })
      .catch(() => null)
      .then(async (blob) => {
        if (blob && blob.size > 0) {
          releaseCanvas(canvas);
          return blob;
        }
        // Some Safari builds expose OffscreenCanvas but fail convertToBlob.
        const fallback = await blobFromHtmlCanvas(canvas, width, height, quality);
        releaseCanvas(canvas);
        return fallback;
      });
  }

  return new Promise((resolve) => {
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => {
        releaseCanvas(canvas);
        resolve(blob && blob.size > 0 ? blob : null);
      },
      'image/jpeg',
      quality,
    );
  });
}

export async function compressImageIfNeeded(
  file: File,
  opts?: CompressImageOptions,
): Promise<File> {
  const targetBytes = opts?.targetBytes ?? DEFAULT_TARGET_BYTES;
  const maxDimension = opts?.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const minQuality = opts?.minQuality ?? DEFAULT_MIN_QUALITY;

  if (!isCompressibleImage(file)) return file;

  let raster: Raster | null = null;
  try {
    raster = await loadRaster(file, maxDimension);
    const { width, height } = raster;
    const maxSide = Math.max(width, height);

    if (file.size <= targetBytes && maxSide <= maxDimension) {
      return file;
    }

    let drawW = Math.max(1, Math.round(width * Math.min(maxDimension / Math.max(maxSide, 1), 1)));
    let drawH = Math.max(1, Math.round(height * Math.min(maxDimension / Math.max(maxSide, 1), 1)));
    let blob: Blob | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      for (const quality of QUALITY_STEPS) {
        if (quality < minQuality) break;
        blob = await canvasToJpegBlob(raster, drawW, drawH, quality);
        if (blob && blob.size <= targetBytes) break;
      }
      if (blob && blob.size <= targetBytes) break;
      drawW = Math.max(1, Math.round(drawW / 2));
      drawH = Math.max(1, Math.round(drawH / 2));
    }

    if (!blob) return file;

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    const compressed = new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    });

    if (compressed.size >= file.size && file.size <= targetBytes) return file;
    return compressed;
  } catch (err) {
    console.warn('[compressImageIfNeeded]', (err as Error)?.message ?? err);
    return file;
  } finally {
    raster?.close();
  }
}

function couldNotShrinkMessage(name: string, size: number, maxMb: number): string {
  return `${name} is ${formatBytes(size)} and could not be reduced under ${maxMb}MB. Skipped.`;
}

export async function prepareAttachmentFilesForUpload(
  incoming: File[],
  maxBytes: number,
): Promise<PrepareAttachmentFilesResult> {
  const files: File[] = [];
  const compressionMessages: string[] = [];
  const skippedMessages: string[] = [];
  const maxMb = Math.round(maxBytes / (1024 * 1024));

  for (const raw of incoming) {
    // PDFs and other non-images keep the upload cap on the original bytes.
    if (!isCompressibleImage(raw)) {
      if (raw.size > maxBytes) {
        skippedMessages.push(`${raw.name} exceeds ${maxMb}MB. Skipped.`);
      } else {
        files.push(raw);
      }
      continue;
    }

    if (raw.size > RAW_IMAGE_PROCESS_CAP_BYTES) {
      skippedMessages.push(
        `${raw.name} is ${formatBytes(raw.size)} and is too large to open on this device. Use a smaller photo or the gallery picker.`,
      );
      continue;
    }

    // iOS Safari paste hands over a full-resolution PNG that is often larger than
    // the upload cap even when the photo itself is not. Compress first, then
    // apply the cap to the file we would actually upload.
    const before = raw.size;
    const processed = await compressImageIfNeeded(raw);
    let chosen = processed;
    if (processed.size > raw.size && raw.size <= maxBytes) {
      chosen = raw;
    }

    if (chosen.size > maxBytes) {
      const shrunk = chosen.size < before;
      skippedMessages.push(
        shrunk
          ? `${raw.name} is ${formatBytes(chosen.size)} after compression and exceeds ${maxMb}MB. Skipped.`
          : couldNotShrinkMessage(raw.name, chosen.size, maxMb),
      );
      continue;
    }

    files.push(chosen);
    if (chosen.size < before * 0.95) {
      compressionMessages.push(`${raw.name}: compressed ${formatBytes(before)} → ${formatBytes(chosen.size)}`);
    }
  }

  return { files, compressionMessages, skippedMessages };
}
