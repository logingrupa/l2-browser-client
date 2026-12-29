export type SharedLoad<Value> = (signal: AbortSignal) => Promise<Value>;

export interface SharedLoadCache<Value> {
  read(key: string, load: SharedLoad<Value>, signal: AbortSignal): Promise<Value>;
  cachedBytes(): number;
}

interface CachedLoad<Value> {
  readonly value: Promise<Value>;
  byteLength: number;
}

export function waitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

export function createSharedLoadCache<Value>(maximumCachedBytes: number, byteLengthOf: (value: Value) => number): SharedLoadCache<Value> {
  if (!Number.isSafeInteger(maximumCachedBytes) || maximumCachedBytes < 0) throw new RangeError("The shared load cache budget must be a non-negative integer.");
  const entries = new Map<string, CachedLoad<Value>>();
  let totalBytes = 0;
  const evictOverBudget = () => {
    for (const [key, entry] of entries) {
      if (totalBytes <= maximumCachedBytes) return;
      if (entry.byteLength === 0) continue;
      entries.delete(key); totalBytes -= entry.byteLength;
    }
  };
  return {
    async read(key, load, signal) {
      signal.throwIfAborted();
      const known = entries.get(key);
      if (known) {
        entries.delete(key); entries.set(key, known);
        return waitUnlessAborted(known.value, signal);
      }
      const entry: CachedLoad<Value> = { value: load(new AbortController().signal), byteLength: 0 };
      entries.set(key, entry);
      entry.value.then(value => {
        if (entries.get(key) !== entry) return;
        entry.byteLength = byteLengthOf(value); totalBytes += entry.byteLength;
        evictOverBudget();
      }, () => { if (entries.get(key) === entry) entries.delete(key); });
      return waitUnlessAborted(entry.value, signal);
    },
    cachedBytes: () => totalBytes,
  };
}
