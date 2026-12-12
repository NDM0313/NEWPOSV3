import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RAW_IMAGE_PROCESS_CAP_BYTES } from './imageCompression';
import { pasteAttachmentFilesFromEvent } from './pasteAttachmentFiles';

function pasteEvent(files: File[]): ClipboardEvent {
  return {
    clipboardData: {
      files,
      items: [],
    },
  } as unknown as ClipboardEvent;
}

describe('pasteAttachmentFilesFromEvent', () => {
  it('lets an oversized image through when imageRawCapBytes is set and still drops an oversized PDF', () => {
    const image = new File([new Uint8Array(32)], 'pasted.png', { type: 'image/png' });
    Object.defineProperty(image, 'size', { value: 15 * 1024 * 1024 });
    const pdf = new File([new Uint8Array(32)], 'scan.pdf', { type: 'application/pdf' });
    Object.defineProperty(pdf, 'size', { value: 15 * 1024 * 1024 });

    const images = pasteAttachmentFilesFromEvent(pasteEvent([image]), {
      maxBytes: 10 * 1024 * 1024,
      imageRawCapBytes: RAW_IMAGE_PROCESS_CAP_BYTES,
    });
    const pdfs = pasteAttachmentFilesFromEvent(pasteEvent([pdf]), {
      maxBytes: 10 * 1024 * 1024,
      imageRawCapBytes: RAW_IMAGE_PROCESS_CAP_BYTES,
    });

    assert.equal(images.length, 1);
    assert.equal(images[0]?.name, 'pasted.png');
    assert.equal(pdfs.length, 0);
  });

  it('still rejects an image above the raw decode cap', () => {
    const image = new File([new Uint8Array(32)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(image, 'size', { value: RAW_IMAGE_PROCESS_CAP_BYTES + 10 });

    const files = pasteAttachmentFilesFromEvent(pasteEvent([image]), {
      maxBytes: 10 * 1024 * 1024,
      imageRawCapBytes: RAW_IMAGE_PROCESS_CAP_BYTES,
    });

    assert.equal(files.length, 0);
  });

  it('keeps the historical size reject when imageRawCapBytes is omitted', () => {
    const image = new File([new Uint8Array(32)], 'pasted.png', { type: 'image/png' });
    Object.defineProperty(image, 'size', { value: 15 * 1024 * 1024 });

    const files = pasteAttachmentFilesFromEvent(pasteEvent([image]), {
      maxBytes: 10 * 1024 * 1024,
    });

    assert.equal(files.length, 0);
  });

  it('accepts a HEIC clipboard image where JPEG paste is allowed', () => {
    const heic = new File([new Uint8Array(2000)], 'photo.heic', { type: 'image/heic' });

    const files = pasteAttachmentFilesFromEvent(pasteEvent([heic]), {
      maxBytes: 10 * 1024 * 1024,
    });

    assert.equal(files.length, 1);
    assert.equal(files[0]?.type, 'image/heic');
  });
});
