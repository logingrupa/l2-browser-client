import { describe, expect, it, vi } from "vitest";
import { createSharedLoadCache, type SharedLoad, waitUnlessAborted } from "../../src/shared/sharedLoadCache";

function bytesOf(length: number, fill: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(length).fill(fill);
}

describe("shared load cache", () => {
  it("loads one hash once for concurrent and later readers and hands every reader the same verified bytes", async () => {
    const cache = createSharedLoadCache(1024, (bytes: Uint8Array) => bytes.byteLength), bytes = bytesOf(10, 7);
    const load = vi.fn<SharedLoad<Uint8Array<ArrayBuffer>>>(async () => bytes);
    const signal = new AbortController().signal;
    const [first, second] = await Promise.all([cache.read("a", load, signal), cache.read("a", load, signal)]);
    expect(await cache.read("a", load, signal)).toBe(bytes);
    expect([first, second]).toEqual([bytes, bytes]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.cachedBytes()).toBe(10);
  });

  it("lets one reader abort without cancelling the shared load for the others", async () => {
    const cache = createSharedLoadCache(1024, (bytes: Uint8Array) => bytes.byteLength);
    let finish!: (bytes: Uint8Array<ArrayBuffer>) => void, loadSignal!: AbortSignal;
    const load: SharedLoad<Uint8Array<ArrayBuffer>> = signal => { loadSignal = signal; return new Promise(resolve => { finish = resolve; }); };
    const aborting = new AbortController(), staying = new AbortController();
    const aborted = cache.read("a", load, aborting.signal), kept = cache.read("a", load, staying.signal);
    aborting.abort(new Error("caster moved on"));
    await expect(aborted).rejects.toThrow("caster moved on");
    finish(bytesOf(4, 1));
    expect(Array.from(await kept)).toEqual([1, 1, 1, 1]);
    expect(loadSignal.aborted).toBe(false);
    await expect(cache.read("b", load, aborting.signal)).rejects.toThrow("caster moved on");
  });

  it("forgets a failed load so the next reader tries again", async () => {
    const cache = createSharedLoadCache(1024, (bytes: Uint8Array) => bytes.byteLength), signal = new AbortController().signal;
    const load = vi.fn<SharedLoad<Uint8Array<ArrayBuffer>>>().mockRejectedValueOnce(new Error("HTTP 503")).mockResolvedValueOnce(bytesOf(3, 2));
    await expect(cache.read("a", load, signal)).rejects.toThrow("HTTP 503");
    expect(Array.from(await cache.read("a", load, signal))).toEqual([2, 2, 2]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently read hashes once the byte budget is exceeded", async () => {
    const cache = createSharedLoadCache(25, (bytes: Uint8Array) => bytes.byteLength), signal = new AbortController().signal;
    const loads = new Map<string, number>();
    const loadFor = (key: string, length: number): SharedLoad<Uint8Array<ArrayBuffer>> => async () => { loads.set(key, (loads.get(key) ?? 0) + 1); return bytesOf(length, 0); };
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("b", loadFor("b", 10), signal);
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("c", loadFor("c", 10), signal);
    expect(cache.cachedBytes()).toBe(20);
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("b", loadFor("b", 10), signal);
    expect([loads.get("a"), loads.get("b"), loads.get("c")]).toEqual([1, 2, 1]);
  });

  it("rejects a wait with the abort reason while the promise is still pending", async () => {
    const controller = new AbortController(), reason = new Error("window closed");
    const waited = waitUnlessAborted(new Promise<never>(() => undefined), controller.signal);
    controller.abort(reason);
    await expect(waited).rejects.toBe(reason);
  });

  it.each([
    ["resolves", () => Promise.resolve(5)],
    ["rejects", () => Promise.reject(new Error("HTTP 503"))],
  ])("removes the abort listener it added once the promise %s", async (_outcome, settlingPromise) => {
    const signal = new AbortController().signal;
    const addListener = vi.spyOn(signal, "addEventListener"), removeListener = vi.spyOn(signal, "removeEventListener");
    await waitUnlessAborted(settlingPromise(), signal).catch(() => undefined);
    expect(addListener).toHaveBeenCalledTimes(1);
    expect(removeListener).toHaveBeenCalledWith("abort", addListener.mock.calls[0]![1]);
  });
});
