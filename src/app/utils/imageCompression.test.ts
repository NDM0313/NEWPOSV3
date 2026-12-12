import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  RAW_IMAGE_PROCESS_CAP_BYTES,
  prepareAttachmentFilesForUpload,
  readImagePixelSizeFromBytes,
} from './imageCompression';

const TEN_MB = 10 * 1024 * 1024;

type BitmapOpts = { resizeWidth?: number; resizeHeight?: number; resizeQuality?: string };

function pngBytes(width: number, height: number, size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52],
    0,
  );
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function pngFile(name: string, width: number, height: number, size: number): File {
  return new File([pngBytes(width, height, size)], name, { type: 'image/png' });
}

describe('readImagePixelSizeFromBytes', () => {
  it('reads a PNG IHDR', () => {
    const size = readImagePixelSizeFromBytes(pngBytes(4032, 3024, 64));
    assert.deepEqual(size, { width: 4032, height: 3024 });
  });

  it('reads a JPEG SOF marker', () => {
    const bytes = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08,
      0x0b, 0xd0,
      0x0f, 0xc0,
      0x01,
    ]);
    assert.deepEqual(readImagePixelSizeFromBytes(bytes), { width: 4032, height: 3024 });
  });
});

describe('prepareAttachmentFilesForUpload', () => {
  const originalCreate = globalThis.createImageBitmap;
  const originalOffscreen = globalThis.OffscreenCanvas;
  let bitmapCalls: Array<BitmapOpts | null> = [];
  let canvases: Array<{ width: number; height: number }> = [];
  let jpegBytes = 20_000;
  let honorResize = true;

  function installDecoder() {
    bitmapCalls = [];
    canvases = [];
    class FakeCanvas {
      width: number;
      height: number;

      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        canvases.push({ width, height });
      }

      getContext() {
        return { drawImage() {} };
      }

      convertToBlob() {
        if (jpegBytes <= 0) return Promise.resolve(null);
        return Promise.resolve(new Blob([new Uint8Array(jpegBytes)], { type: 'image/jpeg' }));
      }
    }

    globalThis.OffscreenCanvas = FakeCanvas as unknown as typeof OffscreenCanvas;
    globalThis.createImageBitmap = (async (blob: Blob, opts?: BitmapOpts) => {
      bitmapCalls.push(opts ?? null);
      const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
      const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
      const headerW = head.length >= 24 ? view.getUint32(16) : 4032;
      const headerH = head.length >= 24 ? view.getUint32(20) : 3024;
      const width = honorResize && opts?.resizeWidth ? opts.resizeWidth : headerW || 4032;
      const height = honorResize && opts?.resizeHeight
        ? opts.resizeHeight
        : honorResize && opts?.resizeWidth
          ? Math.max(1, Math.round((opts.resizeWidth * (headerH || 3024)) / (headerW || 4032)))
          : headerH || 3024;
      return { width, height, close() {} } as ImageBitmap;
    }) as typeof createImageBitmap;
  }

  afterEach(() => {
    globalThis.createImageBitmap = originalCreate;
    globalThis.OffscreenCanvas = originalOffscreen;
    jpegBytes = 20_000;
    honorResize = true;
  });

  it('compresses an over-10MB image before applying the upload cap', async () => {
    installDecoder();
    const raw = pngFile('pasted-1.png', 4032, 3024, 11 * 1024 * 1024);

    const result = await prepareAttachmentFilesForUpload([raw], TEN_MB);

    assert.equal(result.skippedMessages.length, 0);
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0]?.type, 'image/jpeg');
    assert.match(result.files[0]?.name ?? '', /^pasted-1\.jpg$/);
    assert.ok((result.files[0]?.size ?? 0) < TEN_MB);
    assert.ok((result.files[0]?.size ?? 0) < raw.size);
    assert.ok(bitmapCalls.length >= 1);
    assert.ok(bitmapCalls[0]?.resizeWidth);
    assert.match(result.compressionMessages[0] ?? '', /compressed/);
  });

  it('keeps a PDF over the cap skipped and does not decode it', async () => {
    installDecoder();
    const pdf = new File([new Uint8Array(2 * 1024 * 1024)], 'receipt.pdf', { type: 'application/pdf' });

    const result = await prepareAttachmentFilesForUpload([pdf], 1024 * 1024);

    assert.equal(result.files.length, 0);
    assert.equal(result.skippedMessages[0], 'receipt.pdf exceeds 1MB. Skipped.');
    assert.equal(bitmapCalls.length, 0);
  });

  it('keeps a PDF under the cap unchanged', async () => {
    installDecoder();
    const pdf = new File([new Uint8Array(4000)], 'receipt.pdf', { type: 'application/pdf' });

    const result = await prepareAttachmentFilesForUpload([pdf], TEN_MB);

    assert.equal(result.files.length, 1);
    assert.equal(result.files[0], pdf);
    assert.equal(bitmapCalls.length, 0);
  });

  it('rejects a raw image above the decode cap without decoding it', async () => {
    installDecoder();
    const raw = new File([new Uint8Array(32)], 'pasted-huge.png', { type: 'image/png' });
    Object.defineProperty(raw, 'size', { value: RAW_IMAGE_PROCESS_CAP_BYTES + 1 });

    const result = await prepareAttachmentFilesForUpload([raw], TEN_MB);

    assert.equal(result.files.length, 0);
    assert.match(result.skippedMessages[0] ?? '', /too large to open on this device/);
    assert.equal(bitmapCalls.length, 0);
  });

  it('still compresses a gallery-sized image that is already under the upload cap', async () => {
    installDecoder();
    const raw = pngFile('gallery.jpg', 4032, 3024, 2 * 1024 * 1024);
    const jpeg = new File([raw], 'gallery.jpg', { type: 'image/jpeg' });

    const result = await prepareAttachmentFilesForUpload([jpeg], TEN_MB);

    assert.equal(result.skippedMessages.length, 0);
    assert.equal(result.files[0]?.type, 'image/jpeg');
    assert.ok((result.files[0]?.size ?? Infinity) < jpeg.size);
    assert.equal(bitmapCalls.length, 1);
    assert.equal(bitmapCalls[0], null);
    assert.equal(canvases.length, 1);
    assert.equal(canvases[0]?.width, 1920);
  });

  it('returns a small image unchanged', async () => {
    installDecoder();
    const raw = pngFile('gallery.png', 800, 600, 20_000);

    const result = await prepareAttachmentFilesForUpload([raw], TEN_MB);

    assert.equal(result.files[0], raw);
    assert.equal(result.compressionMessages.length, 0);
    assert.equal(canvases.length, 0);
  });

  it('skips an image that cannot be shrunk under the cap', async () => {
    jpegBytes = 0;
    installDecoder();
    const raw = pngFile('pasted-1.png', 4032, 3024, 2 * 1024 * 1024);

    const result = await prepareAttachmentFilesForUpload([raw], 1024 * 1024);

    assert.equal(result.files.length, 0);
    assert.match(result.skippedMessages[0] ?? '', /could not be reduced under 1MB/);
  });

  it('downscales a bitmap that exceeds the iOS canvas limit before encoding', async () => {
    honorResize = false;
    installDecoder();
    globalThis.createImageBitmap = (async () => {
      bitmapCalls.push({ resizeWidth: 9000 });
      return { width: 9000, height: 7000, close() {} } as ImageBitmap;
    }) as typeof createImageBitmap;
    const raw = pngFile('pasted-big.png', 9000, 7000, 64 * 1024);

    const result = await prepareAttachmentFilesForUpload([raw], TEN_MB);

    assert.equal(result.skippedMessages.length, 0);
    assert.equal(result.files.length, 1);
    assert.ok(canvases.length >= 2);
    for (const canvas of canvases) {
      assert.ok(canvas.width <= 4096, `canvas width ${canvas.width}`);
      assert.ok(canvas.height <= 4096, `canvas height ${canvas.height}`);
      assert.ok(canvas.width * canvas.height <= 16_777_216);
    }
  });
});
