import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeResourceUrl } from "../../src/assets/native/nativeResourceUrl";
import { loadNativeActorCatalog } from "../../src/assets/native/loadNativeCatalog";
import { sha256 } from "../../src/assets/package/readAssetPackage";
import { assetFixture } from "../fixtures/assetPackageFixture";
import { servedCharacterZeroPlayerProfile, servedCharacterZeroProfileRow } from "../support/nativeActorCatalogFixtures";
import { playerProfileManifest } from "../support/nativeCatalogIndexFixtures";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("native public resources in browser and Editor Play", () => {
  it("keeps browser root URLs and accepts only bounded native resource paths", () => {
    expect(nativeResourceUrl("/l2/catalog.json")).toBe("/l2/catalog.json");
    for (const protocol of ["https:", "http:", "file:"]) {
      vi.stubGlobal("location", { protocol });
      expect(nativeResourceUrl("/l2/catalog.json")).toBe(protocol === "file:" ? "l2/catalog.json" : "/l2/catalog.json");
      for (const path of ["/assets/model.glb", "l2/catalog.json", "/l2/../private", "/l2/%2e%2e/private", "/l2/a\\b", "/l2//a", "https://elsewhere/l2/catalog.json"]) {
        expect(() => nativeResourceUrl(path)).toThrow("bounded /l2 path");
      }
    }
  });

  it.each(["https:", "file:"])("hash-checks the exact package bytes before the player identity check and rejects corruption under %s", async protocol => {
    vi.stubGlobal("location", { protocol });
    const prefix = protocol === "file:" ? "l2/" : "/l2/";
    const fixture = await assetFixture(), hash = await sha256(fixture.bytes);
    const archive = `/l2/${hash}/asset.l2asset`, profiles = await playerProfileManifest([servedCharacterZeroProfileRow]);
    const catalog = { schemaVersion: 1, models: [{ id: servedCharacterZeroPlayerProfile.catalogId, archive, archiveSha256: hash }], playerProfiles: [profiles.record] };
    const responses = new Map<string, Uint8Array<ArrayBuffer>>([
      [`${prefix}catalog.json`, new TextEncoder().encode(JSON.stringify(catalog))],
      [`${prefix}${profiles.record.manifest.slice("/l2/".length)}`, new Uint8Array(profiles.bytes)],
      [`${prefix}${hash}/asset.l2asset`, new Uint8Array(fixture.bytes)],
    ]);
    const serveResponses = () => {
      const fetcher = vi.fn(async (url: string) => {
        const bytes = responses.get(url);
        return new Response(bytes?.slice().buffer ?? "missing", { status: bytes ? 200 : 404 });
      });
      vi.stubGlobal("fetch", fetcher);
      return fetcher;
    };
    const fetcher = serveResponses();
    const signal = new AbortController().signal;
    await expect(loadNativeActorCatalog(signal, servedCharacterZeroPlayerProfile.id)).rejects.toThrow("Native player body source identity mismatch.");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([...responses.keys()]);
    expect(fetcher).toHaveBeenLastCalledWith(`${prefix}${hash}/asset.l2asset`, { signal: expect.any(AbortSignal) });
    responses.set(`${prefix}${hash}/asset.l2asset`, new Uint8Array([1, 2, 3]));
    serveResponses();
    await expect(loadNativeActorCatalog(new AbortController().signal, servedCharacterZeroPlayerProfile.id)).rejects.toThrow("archive hash mismatch");
  });
});
