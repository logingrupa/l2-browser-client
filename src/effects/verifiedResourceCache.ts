export type VerifiedResourceLoad = (signal: AbortSignal) => Promise<Uint8Array<ArrayBuffer>>;

export interface VerifiedResourceCache {
  read(sha256: string, load: VerifiedResourceLoad, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>>;
  cachedBytes(): number;
}

interface CachedResource {
  readonly bytes: Promise<Uint8Array<ArrayBuffer>>;
  byteLength: number;
}

function waitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

export function createVerifiedResourceCache(maximumCachedBytes: number): VerifiedResourceCache {
  if (!Number.isSafeInteger(maximumCachedBytes) || maximumCachedBytes < 0) throw new RangeError("The verified resource cache budget must be a non-negative integer.");
  const entries = new Map<string, CachedResource>();
  let totalBytes = 0;
  const evictOverBudget = () => {
    for (const [key, entry] of entries) {
      if (totalBytes <= maximumCachedBytes) return;
      if (entry.byteLength === 0) continue;
      entries.delete(key); totalBytes -= entry.byteLength;
    }
  };
  return {
    async read(sha256, load, signal) {
      signal.throwIfAborted();
      const known = entries.get(sha256);
      if (known) {
        entries.delete(sha256); entries.set(sha256, known);
        return waitUnlessAborted(known.bytes, signal);
      }
      const entry: CachedResource = { bytes: load(new AbortController().signal), byteLength: 0 };
      entries.set(sha256, entry);
      entry.bytes.then(bytes => {
        if (entries.get(sha256) !== entry) return;
        entry.byteLength = bytes.byteLength; totalBytes += bytes.byteLength;
        evictOverBudget();
      }, () => { if (entries.get(sha256) === entry) entries.delete(sha256); });
      return waitUnlessAborted(entry.bytes, signal);
    },
    cachedBytes: () => totalBytes,
  };
}
