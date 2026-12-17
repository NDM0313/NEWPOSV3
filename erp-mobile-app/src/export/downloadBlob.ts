const pendingUrls = new Set<string>();

/** Trigger a download and revoke the object URL after the browser has started it. */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') {
    throw new Error('Download requires a browser.');
  }
  const url = URL.createObjectURL(blob);
  pendingUrls.add(url);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  const timer = setTimeout(() => {
    URL.revokeObjectURL(url);
    pendingUrls.delete(url);
  }, 1500);
  if (typeof timer === 'object' && timer && 'unref' in timer) {
    (timer as { unref: () => void }).unref();
  }
}

export function pendingObjectUrlCount(): number {
  return pendingUrls.size;
}
