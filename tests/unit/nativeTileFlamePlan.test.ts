import { afterEach, describe, expect, it, vi } from "vitest";
import * as decodeUtf8JsonModule from "../../src/assets/native/decodeUtf8Json";
import { NativeMaterialLoadError, nativeMaterialProgramPath } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import * as nativeMaterialGraph from "../../src/scene/world/nativeMaterialGraph";
import {
  NativeFlameContractError, nativeFlameModelId, nativeFlameSlotRoots, nativeFlameSourceMesh, nativeFlameTexturePrefix,
} from "../../src/scene/world/nativeFlameGraphContract";
import {
  nativeFlameBillboardTagMissingReason, prepareNativeTileFlamePlan, tileFlameDeclarations,
} from "../../src/scene/world/nativeTileFlamePlan";
import { staticMeshMaterialsResourceAbsentReason } from "../../src/scene/world/staticMeshLibraryMaterials";
import { programFieldEntry, servedFlameTileStore, yawPlacementMatrix } from "../support/nativeTileFlameFixture";

interface MutableNode {
  id: string;
  class: string;
  status: string;
  gapReasons: string[];
  fields: { field: string; value: unknown }[];
}

function findNode(program: Record<string, unknown>, id: string): MutableNode {
  return (program.nodes as MutableNode[]).find(node => node.id === id)!;
}

function setField(node: MutableNode, field: string, value: unknown): void {
  const existing = node.fields.find(entry => entry.field === field);
  if (existing) existing.value = value;
  else node.fields.push(programFieldEntry(field, value));
}

describe("native tile flame plan trust boundaries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubResponses(responses: ReadonlyMap<string, Uint8Array<ArrayBuffer>>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
  }

  it("extracts a verified NativeFlamePlan with real slotGraphSha256s and no fabricated graph file", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const result = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(result.kind).toBe("plan");
    if (result.kind !== "plan") return;
    expect(result.plan.modelId).toBe(nativeFlameModelId);
    expect(result.plan.sourceMesh).toBe(nativeFlameSourceMesh);
    expect(result.plan.graph).toBeNull();
    expect(result.plan.slotGraphSha256s).toEqual(["a".repeat(64), "b".repeat(64)]);
    expect(result.plan.billboard).toBe(true);
    expect(result.plan.animation.frames).toHaveLength(16);
    expect(result.plan.animation.maxFrameRate).toBe(30);
    expect(result.plan.fade.color1.rgbaBytes).toEqual([49, 27, 21, 0]);
    expect(result.plan.fade.color2.rgbaBytes).toEqual([124, 67, 46, 0]);
    expect(result.plan.resources.size).toBe(17);
  });

  it("delegates preserved graph.json archives, converts contract and non-object JSON refusals to gaps, and rethrows integrity errors", async () => {
    const pinnedSourceSha256 = "259ed78d45a1ac4780cd3f8eb34c2907cac0e702518dc39c78d81825d6e00a98";
    const store = await servedFlameTileStore({
      extraArchiveFiles: [{ name: "native-materials/graph.json", bytes: new TextEncoder().encode("{}"), mime: "application/json" }],
    });
    stubResponses(store.responses);

    const preservedPlan = { modelId: nativeFlameModelId, sourceMesh: nativeFlameSourceMesh, billboard: true } as unknown as nativeMaterialGraph.PreservedNativeFlamePlan;
    const graphSpy = vi.spyOn(nativeMaterialGraph, "prepareNativeFlameGraph").mockResolvedValueOnce(preservedPlan);
    const readyResult = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(graphSpy).toHaveBeenCalledOnce();
    expect(readyResult).toEqual({ kind: "plan", plan: preservedPlan, slotProgramIds: null });

    graphSpy.mockRejectedValueOnce(new NativeFlameContractError("Native flame graph: bUseBillBoard is false for flame model."));
    const falseBillboardResult = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(falseBillboardResult).toEqual({ kind: "gap", reason: expect.stringContaining("bUseBillBoard is false") });

    graphSpy.mockRejectedValueOnce(new NativeFlameContractError("Native flame graph: unsupported shader blending operation."));
    const contractGapResult = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(contractGapResult).toEqual({ kind: "gap", reason: expect.stringContaining("unsupported shader blending operation") });

    graphSpy.mockRejectedValueOnce(new Error("Native flame graph: native mip bytes differ from the original export."));
    await expect(prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal))
      .rejects.toThrow("native mip bytes differ from the original export");

    graphSpy.mockRestore();
    await expect(prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal))
      .rejects.toThrow("model source identity differs");

    const nonObjectGraphStore = await servedFlameTileStore({
      archiveSourceSha256: pinnedSourceSha256,
      extraArchiveFiles: [{ name: "native-materials/graph.json", bytes: new TextEncoder().encode("[]"), mime: "application/json" }],
    });
    stubResponses(nonObjectGraphStore.responses);
    const nonObjectGraphResult = await prepareNativeTileFlamePlan(nonObjectGraphStore.tileManifest, nonObjectGraphStore.flameModelArchive, new AbortController().signal);
    expect(nonObjectGraphResult).toEqual({ kind: "gap", reason: expect.stringContaining("must be an object") });

    const invalidGraphJsonStore = await servedFlameTileStore({
      archiveSourceSha256: pinnedSourceSha256,
      extraArchiveFiles: [{ name: "native-materials/graph.json", bytes: new TextEncoder().encode("{not-json"), mime: "application/json" }],
    });
    stubResponses(invalidGraphJsonStore.responses);
    const invalidGraphJsonResult = await prepareNativeTileFlamePlan(invalidGraphJsonStore.tileManifest, invalidGraphJsonStore.flameModelArchive, new AbortController().signal);
    expect(invalidGraphJsonResult).toEqual({ kind: "gap", reason: expect.stringContaining("invalid JSON") });

    const oversizedGraphBytes = new Uint8Array(1024 * 1024 + 2);
    oversizedGraphBytes.fill(0x20);
    oversizedGraphBytes[0] = 0x7b;
    oversizedGraphBytes[oversizedGraphBytes.length - 1] = 0x7d;
    const oversizedGraphStore = await servedFlameTileStore({
      archiveSourceSha256: pinnedSourceSha256,
      extraArchiveFiles: [{ name: "native-materials/graph.json", bytes: oversizedGraphBytes, mime: "application/json" }],
    });
    stubResponses(oversizedGraphStore.responses);
    const oversizedGraphFailure = await prepareNativeTileFlamePlan(oversizedGraphStore.tileManifest, oversizedGraphStore.flameModelArchive, new AbortController().signal).catch(error => error);
    expect(oversizedGraphFailure).toBeInstanceOf(Error);
    expect(oversizedGraphFailure).not.toBeInstanceOf(NativeFlameContractError);
    expect((oversizedGraphFailure as Error).message).toContain("JSON is oversized");
  });

  it("returns a named gap when a tile declares Default_Flame01 with two different archives", () => {
    const placement = {
      id: "interlude:20_20.StaticMeshActor10", modelId: nativeFlameModelId, sourceActor: "20_20.StaticMeshActor10", exportIndex: 10,
      sourceMesh: nativeFlameSourceMesh, matrix: yawPlacementMatrix(1, 2, 3, 0.5, 0), materialOverrides: [] as const, collision: {},
      vertexStreams: { status: "gap" as const, reason: "static-mesh-vertex-streams-unstaged" },
    };
    expect(tileFlameDeclarations([
      { models: [{ id: nativeFlameModelId, archive: "/l2/a/asset.l2asset", archiveSha256: "a".repeat(64), vertexStreams: placement.vertexStreams, placements: [placement] }] },
      { models: [{ id: nativeFlameModelId, archive: "/l2/b/asset.l2asset", archiveSha256: "b".repeat(64), vertexStreams: placement.vertexStreams, placements: [placement] }] },
    ])).toEqual({ kind: "gap", reason: expect.stringContaining("two archives") });
  });

  it("rejects archive model identity mismatches and PNG IHDR dimension mismatches as integrity errors", async () => {
    const wrongModel = await servedFlameTileStore({ archiveModelId: "interlude:Other.Mesh", archiveSourceObject: "Other.Mesh" });
    stubResponses(wrongModel.responses);
    await expect(prepareNativeTileFlamePlan(wrongModel.tileManifest, wrongModel.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(`id interlude:Other.Mesh is not ${nativeFlameModelId}`);

    const wrongSourceObject = await servedFlameTileStore({ archiveSourceObject: "Other.Mesh" });
    stubResponses(wrongSourceObject.responses);
    await expect(prepareNativeTileFlamePlan(wrongSourceObject.tileManifest, wrongSourceObject.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(`source.object Other.Mesh is not ${nativeFlameSourceMesh}`);

    const wrongPngHeader = await servedFlameTileStore({ glowPngWidth: 2 });
    stubResponses(wrongPngHeader.responses);
    await expect(prepareNativeTileFlamePlan(wrongPngHeader.tileManifest, wrongPngHeader.flameModelArchive, new AbortController().signal))
      .rejects.toThrow("PNG dimensions/header differ");

    const httpFailedStore = await servedFlameTileStore();
    const listingPath = httpFailedStore.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!.manifest;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === listingPath) return new Response("server error", { status: 500 });
      const body = httpFailedStore.responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
    await expect(prepareNativeTileFlamePlan(httpFailedStore.tileManifest, httpFailedStore.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(/HTTP 500/);

    const hashFailedStore = await servedFlameTileStore();
    const corruptedListing = new Uint8Array(hashFailedStore.responses.get(listingPath)!.slice());
    corruptedListing[0] = corruptedListing[0]! ^ 1;
    const corruptedResponses = new Map(hashFailedStore.responses);
    corruptedResponses.set(listingPath, corruptedListing);
    stubResponses(corruptedResponses);
    await expect(prepareNativeTileFlamePlan(hashFailedStore.tileManifest, hashFailedStore.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(/hash|SHA-256|length/i);
  });

  it("rethrows program.json HTTP, byte-count, and SHA-256 failures even when the other slot fails with a soft program gap first", async () => {
    const baseStore = await servedFlameTileStore();
    const slotZeroPath = nativeMaterialProgramPath(baseStore.slotProgramIds[0]);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === slotZeroPath) return new Response("server error", { status: 500 });
      const body = baseStore.responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
    await expect(prepareNativeTileFlamePlan(baseStore.tileManifest, baseStore.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(NativeMaterialLoadError);

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === slotZeroPath) return new Response(new Uint8Array(0), { status: 200 });
      const body = baseStore.responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
    await expect(prepareNativeTileFlamePlan(baseStore.tileManifest, baseStore.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(/holds 0 bytes/);

    const corruptedProgram = new Uint8Array(baseStore.responses.get(slotZeroPath)!.slice());
    corruptedProgram[0] = corruptedProgram[0]! ^ 1;
    const corruptedProgramResponses = new Map(baseStore.responses);
    corruptedProgramResponses.set(slotZeroPath, corruptedProgram);
    stubResponses(corruptedProgramResponses);
    await expect(prepareNativeTileFlamePlan(baseStore.tileManifest, baseStore.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(/differs from its SHA-256/);

    const malformedSlotZeroStore = await servedFlameTileStore({ slotZeroProgramBytes: new Uint8Array(new TextEncoder().encode("{not-json")) });
    const slotOnePath = nativeMaterialProgramPath(malformedSlotZeroStore.slotProgramIds[1]);
    let releaseSlotOneFailure!: () => void;
    const slotOneGate = new Promise<void>(resolve => { releaseSlotOneFailure = resolve; });
    const realDecodeUtf8Json = decodeUtf8JsonModule.decodeUtf8Json;
    vi.spyOn(decodeUtf8JsonModule, "decodeUtf8Json").mockImplementation((bytes, invalidJson) => {
      try {
        return realDecodeUtf8Json(bytes, invalidJson);
      } catch (error) {
        queueMicrotask(() => { releaseSlotOneFailure(); });
        throw error;
      }
    });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === slotOnePath) {
        await slotOneGate;
        return new Response("server error", { status: 500 });
      }
      const body = malformedSlotZeroStore.responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
    const concurrentFailure = await prepareNativeTileFlamePlan(
      malformedSlotZeroStore.tileManifest, malformedSlotZeroStore.flameModelArchive, new AbortController().signal,
    ).catch(error => error);
    expect(concurrentFailure).toBeInstanceOf(NativeMaterialLoadError);
    expect((concurrentFailure as Error).message).toContain("answered 500");
  });

  it("returns named gaps for missing or malformed static-mesh-materials, provenance, program JSON, and missing/duplicate/false bUseBillBoard", async () => {
    const malformedJsonBytes = new Uint8Array(new TextEncoder().encode("{not-json"));
    const cases = [
      { label: "static-mesh-materials", options: { includeStaticMeshMaterials: false }, pattern: staticMeshMaterialsResourceAbsentReason },
      { label: "malformed static-mesh-materials", options: { mutateStaticMeshMaterialsListing: (listing: Record<string, unknown>) => { listing.kind = "wrong-kind"; } }, pattern: "static-mesh-materials-invalid:" },
      { label: "missing provenance", options: { includeProvenance: false }, pattern: nativeFlameBillboardTagMissingReason },
      { label: "malformed provenance JSON", options: { provenanceBytes: malformedJsonBytes }, pattern: nativeFlameBillboardTagMissingReason },
      { label: "malformed program JSON", options: { slotZeroProgramBytes: malformedJsonBytes }, pattern: "not UTF-8 JSON" },
      { label: "missing tag", options: { includeBillboardTag: false }, pattern: nativeFlameBillboardTagMissingReason },
      { label: "duplicate tag", options: { billboardTags: [
        { name: "bUseBillBoard", type: 3, status: "decoded", value: true },
        { name: "bUseBillBoard", type: 3, status: "decoded", value: true },
      ] }, pattern: nativeFlameBillboardTagMissingReason },
      { label: "false billboard", options: { billboardTags: [
        { name: "bUseBillBoard", type: 3, status: "decoded", value: false },
      ] }, pattern: "bUseBillBoard is false" },
    ] as const;
    for (const testCase of cases) {
      const store = await servedFlameTileStore(testCase.options);
      stubResponses(store.responses);
      const result = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
      expect(result, testCase.label).toEqual({ kind: "gap", reason: expect.stringContaining(testCase.pattern) });
    }
  });

  it.each([
    ["program-gap-reasons", (slot0: Record<string, unknown>) => { slot0.gapReasons = ["unsupported-node"]; }, "gap reasons"],
    ["program-root-mismatch", (slot0: Record<string, unknown>) => { slot0.root = `${nativeFlameTexturePrefix}de_fire_0000`; }, "does not match"],
    ["missing-program-node", (slot0: Record<string, unknown>) => { slot0.nodes = (slot0.nodes as MutableNode[]).filter(node => node.id !== `${nativeFlameTexturePrefix}de_fire_0004`); }, "does not hold"],
    ["missing-program-field", (slot0: Record<string, unknown>) => { const shader = findNode(slot0, nativeFlameSlotRoots[0]); shader.fields = shader.fields.filter(field => field.field !== "OutputBlending"); }, "OutputBlending is not a field"],
    ["wrong-output-blending", (slot0: Record<string, unknown>) => { setField(findNode(slot0, nativeFlameSlotRoots[0]), "OutputBlending", { ordinal: 1, name: "OB_Masked" }); }, "unsupported shader blending operation"],
    ["active-inactive-flag", (slot0: Record<string, unknown>) => { setField(findNode(slot0, nativeFlameSlotRoots[0]), "ZWrite", true); }, "unsupported active ZWrite"],
    ["active-inactive-ref", (slot0: Record<string, unknown>) => { setField(findNode(slot0, nativeFlameSlotRoots[0]), "Opacity", { node: `${nativeFlameTexturePrefix}de_fire_0000` }); }, "unsupported Opacity dependency"],
    ["external-ref", (slot0: Record<string, unknown>) => { setField(findNode(slot0, nativeFlameSlotRoots[0]), "Diffuse", { externalObject: "Other.External" }); }, "unresolved external reference"],
    ["cyclic-anim-next", (slot0: Record<string, unknown>) => { setField(findNode(slot0, `${nativeFlameTexturePrefix}de_fire_0001`), "AnimNext", { node: `${nativeFlameTexturePrefix}de_fire_0000` }); }, "AnimNext chain is cyclic or differs"],
    ["total-frame-num-mismatch", (slot0: Record<string, unknown>) => { setField(findNode(slot0, `${nativeFlameTexturePrefix}de_fire_0000`), "TotalFrameNum", 15); }, "AnimNext count differs from TotalFrameNum"],
  ] as const)("returns a named gap for slot 0 refusal %s", async (_name, mutateSlotZeroProgram, expectedPattern) => {
    const store = await servedFlameTileStore({ mutateSlotZeroProgram });
    stubResponses(store.responses);
    const result = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(result).toEqual({ kind: "gap", reason: expect.stringContaining(expectedPattern) });
  });

  it.each([
    ["wrong-combiner-dependency", (slot1: Record<string, unknown>) => { setField(findNode(slot1, `${nativeFlameTexturePrefix}de_fire_glow_s`), "Mask", { node: `${nativeFlameTexturePrefix}de_fire_glow` }); }, "unsupported combiner dependencies"],
    ["wrong-fade-class", (slot1: Record<string, unknown>) => { findNode(slot1, `${nativeFlameTexturePrefix}FadeColor0`).class = "Engine.ConstantColor"; }, "not a reviewed Engine.FadeColor"],
    ["wrong-fade-fallback", (slot1: Record<string, unknown>) => { setField(findNode(slot1, `${nativeFlameTexturePrefix}FadeColor0`), "FallbackMaterial", null); }, "unsupported FadeColor dependencies"],
    ["animated-glow", (slot1: Record<string, unknown>) => { setField(findNode(slot1, `${nativeFlameTexturePrefix}de_fire_glow`), "AnimNext", { node: `${nativeFlameTexturePrefix}de_fire_glow` }); }, "unsupported animated glow dependency"],
  ] as const)("returns a named gap for slot 1 refusal %s", async (_name, mutateSlotOneProgram, expectedPattern) => {
    const store = await servedFlameTileStore({ mutateSlotOneProgram });
    stubResponses(store.responses);
    const result = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(result).toEqual({ kind: "gap", reason: expect.stringContaining(expectedPattern) });
  });
});
