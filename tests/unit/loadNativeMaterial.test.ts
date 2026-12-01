import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createNativeMaterialLoader, loadNativeMaterial, NativeMaterialLoadError, nativeMaterialProgramPath,
} from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { textureMipLevelStorePath } from "../../src/materials/ue2/model/textureMipChain";
import {
  canonicalProgramBytes, encodeSolidRgbaPng, enumValue, field, nodeReference, programOf, reviewedNode, sha256Hex, swatchTextureNode, swatchTextureRgba,
  syntheticSwatchProgram, textureImageFor, type FixtureProgram, type FixtureTextureImage,
} from "../support/materialProgramFixture";
import { mipChainSwatch } from "../support/nativeMipChainFixture";

afterEach(() => { vi.unstubAllGlobals(); });

function swatchProgramWithTextureSize(image: FixtureTextureImage, width: number, height: number): FixtureProgram {
  const program = syntheticSwatchProgram(image);
  return { ...program, nodes: program.nodes.map(node => node.class !== "Engine.Texture" ? node : { ...node, fields: node.fields.map(entry =>
    entry.field === "USize" ? { ...entry, value: width } : entry.field === "VSize" ? { ...entry, value: height } : entry) }) };
}

function serveSwatchProgramWithTexture(width: number, height: number, programSize: readonly [number, number] = [width, height]) {
  const png = encodeSolidRgbaPng(width, height, swatchTextureRgba), image = textureImageFor(png);
  const programBytes = canonicalProgramBytes(swatchProgramWithTextureSize(image, ...programSize)), materialId = sha256Hex(programBytes);
  const servedFiles = new Map<string, Uint8Array>([[nativeMaterialProgramPath(materialId), programBytes], [image.path, png]]);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const bytes = servedFiles.get(url);
    return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
  }));
  return { materialId, image };
}

describe("UE2 material library texture loading", () => {
  it.each([[2048, 512], [512, 2048], [1024, 2048]])("decodes a pinned %i x %i texture, the long edge of Interlude static mesh textures", async (width, height) => {
    const served = serveSwatchProgramWithTexture(width, height);
    const loaded = await loadNativeMaterial(served.materialId, new AbortController().signal);
    expect(loaded.plan.status).toBe("compiled");
    const pixels = loaded.texturePixels.get(served.image.sha256);
    expect(pixels).toMatchObject({ width, height });
    expect([...pixels!.rgba.subarray(0, 4)]).toEqual([...swatchTextureRgba]);
    expect([...pixels!.rgba.subarray(pixels!.rgba.length - 4)]).toEqual([...swatchTextureRgba]);
  });

  it("refuses a texture whose decoded size differs from its program's Engine.Texture USize and VSize", async () => {
    const served = serveSwatchProgramWithTexture(512, 256, [256, 512]);
    await expect(loadNativeMaterial(served.materialId, new AbortController().signal))
      .rejects.toThrow(/decodes to 512 x 256, not its Engine.Texture USize x VSize 256 x 512/);
  });

  it("fetches pinned mip levels concurrently in Promise.all while keeping source level order and per-level checks", async () => {
    const swatch = mipChainSwatch("l2_skies.FlareSet.Sun01");
    const mipPaths = swatch.fixture.mips.map(level => textureMipLevelStorePath(level.sha256));
    const mipPathSet = new Set(mipPaths);
    const waitingMipResolvers: (() => void)[] = [];
    let releasedAll = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const bytes = swatch.servedFiles.get(url);
      if (mipPathSet.has(url)) {
        await new Promise<void>(resolve => {
          waitingMipResolvers.push(resolve);
          if (waitingMipResolvers.length === mipPaths.length) {
            releasedAll = true;
            for (const release of waitingMipResolvers.slice().reverse()) release();
          }
        });
      }
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    const loaded = await loadNativeMaterial(swatch.materialId, new AbortController().signal);
    expect(releasedAll).toBe(true);
    const [chain] = [...loaded.textureMipChains.values()];
    expect(chain?.levels.map(level => [level.width, level.height, sha256Hex(level.data)]))
      .toEqual(swatch.fixture.mips.map(level => [level.width, level.height, level.sha256]));

    const truncatedPath = mipPaths[2]!;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const bytes = swatch.servedFiles.get(url);
      if (url === truncatedPath) return new Response(bytes!.slice(0, bytes!.length - 1), { status: 200 });
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    await expect(loadNativeMaterial(swatch.materialId, new AbortController().signal))
      .rejects.toThrow(/differs from its SHA-256/);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const bytes = swatch.servedFiles.get(url);
      if (url === truncatedPath) return new Response(new Uint8Array(0), { status: 200 });
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    await expect(loadNativeMaterial(swatch.materialId, new AbortController().signal))
      .rejects.toThrow(/holds 0 bytes, outside 1 to/);

    const levelOnePath = mipPaths[1]!;
    const levelThreePath = mipPaths[3]!;
    let releaseLevelOne!: () => void;
    const levelOneGate = new Promise<void>(resolve => { releaseLevelOne = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === levelOnePath) {
        await levelOneGate;
        const corrupted = swatch.servedFiles.get(url)!.slice();
        corrupted[0] = corrupted[0]! ^ 1;
        return new Response(corrupted, { status: 200 });
      }
      if (url === levelThreePath) {
        queueMicrotask(() => { releaseLevelOne(); });
        return new Response("server error", { status: 500 });
      }
      const bytes = swatch.servedFiles.get(url);
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    await expect(loadNativeMaterial(swatch.materialId, new AbortController().signal))
      .rejects.toThrow(new RegExp(`${levelOnePath}.*differs from its SHA-256`));
  });

  it("caches program, PNG, and mip level fetches across duplicate program keys and shared textures without retrying failures", async () => {
    const swatch = mipChainSwatch("l2_skies.FlareSet.Sun01");
    const mipCount = swatch.fixture.mips.length;
    const { width, height } = swatch.fixture.mips[0]!;
    const secondProgramDoc = programOf("Synthetic.SecondShader", [
      reviewedNode("Synthetic.SecondShader", "Engine.Shader", [
        field("Diffuse", nodeReference("Synthetic.SharedTexture")),
        field("OutputBlending", enumValue(0, "OB_Normal")),
        field("TwoSided", true),
      ]),
      {
        ...swatchTextureNode("Synthetic.SharedTexture", swatch.image),
        fields: swatchTextureNode("Synthetic.SharedTexture", swatch.image).fields.map(entry =>
          entry.field === "USize" ? field("USize", width) : entry.field === "VSize" ? field("VSize", height) : entry),
      },
    ]);
    const secondProgramBytes = new Uint8Array(canonicalProgramBytes(secondProgramDoc));
    const secondMaterialId = sha256Hex(secondProgramBytes);
    const servedFiles = new Map(swatch.servedFiles);
    servedFiles.set(nativeMaterialProgramPath(secondMaterialId), secondProgramBytes);

    const fetchedCounts = new Map<string, number>();
    const stubCountingFetch = () => {
      fetchedCounts.clear();
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        fetchedCounts.set(url, (fetchedCounts.get(url) ?? 0) + 1);
        const bytes = servedFiles.get(url);
        return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
      }));
    };
    const countSummary = () => {
      let programs = 0, pngs = 0, mips = 0;
      for (const [url, count] of fetchedCounts) {
        if (url.endsWith("/program.json")) programs += count;
        else if (url.endsWith(".png")) pngs += count;
        else mips += count;
      }
      return { programs, pngs, mips, total: programs + pngs + mips };
    };

    stubCountingFetch();
    await Promise.all([
      loadNativeMaterial(swatch.materialId, new AbortController().signal),
      loadNativeMaterial(swatch.materialId, new AbortController().signal),
      loadNativeMaterial(swatch.materialId, new AbortController().signal),
      loadNativeMaterial(secondMaterialId, new AbortController().signal),
    ]);
    expect(countSummary()).toEqual({ programs: 4, pngs: 4, mips: 4 * mipCount, total: 4 * (2 + mipCount) });

    stubCountingFetch();
    const loader = createNativeMaterialLoader();
    const [firstA, secondA, thirdA, loadedB] = await Promise.all([
      loader.load(swatch.materialId, new AbortController().signal),
      loader.load(swatch.materialId, new AbortController().signal),
      loader.load(swatch.materialId, new AbortController().signal),
      loader.load(secondMaterialId, new AbortController().signal),
    ]);
    expect(firstA).toBe(secondA);
    expect(firstA).toBe(thirdA);
    expect(loadedB.texturePixels.get(swatch.image.sha256)).toBe(firstA.texturePixels.get(swatch.image.sha256));
    expect(countSummary()).toEqual({ programs: 2, pngs: 1, mips: mipCount, total: 3 + mipCount });
    loader.dispose();

    const failingId = "f".repeat(64);
    const failingPath = nativeMaterialProgramPath(failingId);
    let failingFetches = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === failingPath) { failingFetches += 1; return new Response("server error", { status: 500 }); }
      return new Response("missing", { status: 404 });
    }));
    const failingLoader = createNativeMaterialLoader();
    const firstFailure = await failingLoader.load(failingId, new AbortController().signal).catch(error => error);
    const secondFailure = await failingLoader.load(failingId, new AbortController().signal).catch(error => error);
    expect(firstFailure).toBeInstanceOf(NativeMaterialLoadError);
    expect(secondFailure).toBe(firstFailure);
    expect(failingFetches).toBe(1);
    failingLoader.dispose();
  });

  it("isolates one aborted caller signal from another caller sharing the same in-flight program load", async () => {
    const swatch = mipChainSwatch("l2_skies.FlareSet.Sun01");
    let releaseProgram!: () => void;
    const gate = new Promise<void>(resolve => { releaseProgram = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === nativeMaterialProgramPath(swatch.materialId)) await gate;
      const bytes = swatch.servedFiles.get(url);
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    const loader = createNativeMaterialLoader();
    const abortedCaller = new AbortController();
    const activeCaller = new AbortController();
    const abortedLoad = loader.load(swatch.materialId, abortedCaller.signal);
    const activeLoad = loader.load(swatch.materialId, activeCaller.signal);
    abortedCaller.abort(new Error("chunk removed"));
    await expect(abortedLoad).rejects.toThrow("chunk removed");
    releaseProgram();
    const loaded = await activeLoad;
    expect(loaded.materialId).toBe(swatch.materialId);
    loader.dispose();
  });

  it("aborts in-flight loads for live-signal callers on dispose, rejects later loads without fetching, and clears all three caches", async () => {
    const swatch = mipChainSwatch("l2_skies.FlareSet.Sun01");
    let fetchSignalsReceived = 0;
    let fetchCallsAfterDispose = 0;
    let disposedFlag = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (disposedFlag) fetchCallsAfterDispose += 1;
      const bytes = swatch.servedFiles.get(url);
      if (url === nativeMaterialProgramPath(swatch.materialId)) {
        fetchSignalsReceived += 1;
        const fetchSignal = init?.signal;
        await new Promise<void>((_, reject) => {
          if (fetchSignal?.aborted) { reject(fetchSignal.reason); return; }
          fetchSignal?.addEventListener("abort", () => reject(fetchSignal.reason), { once: true });
        });
      }
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    const inFlightLoader = createNativeMaterialLoader();
    const liveCaller = new AbortController();
    const inFlight = inFlightLoader.load(swatch.materialId, liveCaller.signal);
    expect(fetchSignalsReceived).toBe(1);
    disposedFlag = true;
    inFlightLoader.dispose();
    await expect(inFlight).rejects.toThrow();
    expect(liveCaller.signal.aborted).toBe(false);
    await expect(inFlightLoader.load(swatch.materialId, new AbortController().signal)).rejects.toThrow();
    expect(fetchCallsAfterDispose).toBe(0);

    let releaseBufferedFetch!: () => void;
    const bufferedGate = new Promise<void>(resolve => { releaseBufferedFetch = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === nativeMaterialProgramPath(swatch.materialId)) await bufferedGate;
      const bytes = swatch.servedFiles.get(url);
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    const bufferedLoader = createNativeMaterialLoader();
    const bufferedCaller = new AbortController();
    const bufferedLoad = bufferedLoader.load(swatch.materialId, bufferedCaller.signal);
    bufferedLoader.dispose();
    releaseBufferedFetch();
    await expect(bufferedLoad).rejects.toThrow();
    expect(bufferedCaller.signal.aborted).toBe(false);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const bytes = swatch.servedFiles.get(url);
      return new Response(bytes === undefined ? null : bytes.slice(), { status: bytes === undefined ? 404 : 200 });
    }));
    const cacheLoader = createNativeMaterialLoader();
    await cacheLoader.load(swatch.materialId, new AbortController().signal);
    const clearedBeforeSizes: number[] = [];
    const clearedMaps: Map<unknown, unknown>[] = [];
    const originalClear = Map.prototype.clear;
    const clearSpy = vi.spyOn(Map.prototype, "clear").mockImplementation(function (this: Map<unknown, unknown>) {
      clearedBeforeSizes.push(this.size);
      clearedMaps.push(this);
      originalClear.call(this);
    });
    cacheLoader.dispose();
    clearSpy.mockRestore();
    expect(clearedBeforeSizes).toEqual([1, 1, swatch.fixture.mips.length]);
    expect(clearedMaps.map(cache => cache.size)).toEqual([0, 0, 0]);
  });
});
