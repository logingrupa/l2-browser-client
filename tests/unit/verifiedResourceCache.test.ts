import { describe, expect, it, vi } from "vitest";
import { createVerifiedResourceCache, type VerifiedResourceLoad } from "../../src/effects/verifiedResourceCache";

function bytesOf(length: number, fill: number): Uint8Array<ArrayBuffer> {
  return new Uint8Array(length).fill(fill);
}

describe("verified resource cache", () => {
  it("loads one hash once for concurrent and later readers and hands every reader the same verified bytes", async () => {
    const cache = createVerifiedResourceCache(1024), bytes = bytesOf(10, 7);
    const load = vi.fn<VerifiedResourceLoad>(async () => bytes);
    const signal = new AbortController().signal;
    const [first, second] = await Promise.all([cache.read("a", load, signal), cache.read("a", load, signal)]);
    expect(await cache.read("a", load, signal)).toBe(bytes);
    expect([first, second]).toEqual([bytes, bytes]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.cachedBytes()).toBe(10);
  });

  it("lets one reader abort without cancelling the shared load for the others", async () => {
    const cache = createVerifiedResourceCache(1024);
    let finish!: (bytes: Uint8Array<ArrayBuffer>) => void, loadSignal!: AbortSignal;
    const load: VerifiedResourceLoad = signal => { loadSignal = signal; return new Promise(resolve => { finish = resolve; }); };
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
    const cache = createVerifiedResourceCache(1024), signal = new AbortController().signal;
    const load = vi.fn<VerifiedResourceLoad>().mockRejectedValueOnce(new Error("HTTP 503")).mockResolvedValueOnce(bytesOf(3, 2));
    await expect(cache.read("a", load, signal)).rejects.toThrow("HTTP 503");
    expect(Array.from(await cache.read("a", load, signal))).toEqual([2, 2, 2]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently read hashes once the byte budget is exceeded", async () => {
    const cache = createVerifiedResourceCache(25), signal = new AbortController().signal;
    const loads = new Map<string, number>();
    const loadFor = (key: string, length: number): VerifiedResourceLoad => async () => { loads.set(key, (loads.get(key) ?? 0) + 1); return bytesOf(length, 0); };
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("b", loadFor("b", 10), signal);
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("c", loadFor("c", 10), signal);
    expect(cache.cachedBytes()).toBe(20);
    await cache.read("a", loadFor("a", 10), signal);
    await cache.read("b", loadFor("b", 10), signal);
    expect([loads.get("a"), loads.get("b"), loads.get("c")]).toEqual([1, 2, 1]);
  });
});
