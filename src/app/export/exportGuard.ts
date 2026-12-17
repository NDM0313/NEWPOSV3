import { ExportInProgressError } from './types';

const inflight = new Map<string, Promise<unknown>>();

export function resetExportGuards(): void {
  inflight.clear();
}

/**
 * One in-flight export per key. A second click rejects instead of producing a second file.
 */
export function runGuarded<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (inflight.has(key)) {
    return Promise.reject(new ExportInProgressError());
  }
  const pending = fn();
  inflight.set(key, pending);
  return pending.finally(() => {
    if (inflight.get(key) === pending) inflight.delete(key);
  });
}
