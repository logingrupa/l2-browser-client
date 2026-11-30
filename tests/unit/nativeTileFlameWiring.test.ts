import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { createNativeFlamePresentation, type NativeFlamePresentation } from "../../src/scene/world/nativeFlamePresentation";
import {
  nativeFlameBillboardTagMissingReason, nativeFlameModelId, nativeFlameSourceMesh, prepareNativeTileFlamePlan,
  tileFlameDeclarations, type NativeTileFlameChunk, type NativeTileFlameChunkListener, type NativeTileFlameSource,
} from "../../src/scene/world/nativeTileFlamePlan";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import { attachNativeTileSystems } from "../../src/scene/world/attachNativeTileSystems";
import { staticMeshMaterialsResourceAbsentReason } from "../../src/scene/world/staticMeshLibraryMaterials";
import {
  createTileFlameInstance, createTileFlameMaterialsPair, servedFlameTileStore, yawPlacementMatrix,
} from "../support/nativeTileFlameFixture";
import { provideDayNightTimeOfDay } from "../support/worldTimeOfDayFixture";

describe("native tile flame wiring", () => {
  let engine: NullEngine, scene: Scene;
  const presentations: NativeFlamePresentation[] = [];

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    vi.spyOn(ShaderMaterial.prototype, "isReady").mockReturnValue(true);
  });

  afterEach(() => {
    for (const owner of presentations.splice(0)) owner.dispose();
    scene.dispose();
    engine.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubResponses(responses: ReadonlyMap<string, Uint8Array<ArrayBuffer>>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
  }

  it("extracts a verified NativeFlamePlan from served static-mesh-materials programs and provenance bUseBillBoard", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const plan = await prepareNativeTileFlamePlan(store.tileManifest, store.flameModelArchive, new AbortController().signal);
    expect(plan.modelId).toBe(nativeFlameModelId);
    expect(plan.sourceMesh).toBe(nativeFlameSourceMesh);
    expect(plan.billboard).toBe(true);
    expect(plan.animation.frames).toHaveLength(16);
    expect(plan.animation.maxFrameRate).toBe(30);
    expect(plan.fade.color1.rgbaBytes).toEqual([49, 27, 21, 0]);
    expect(plan.fade.color2.rgbaBytes).toEqual([124, 67, 46, 0]);
    expect(plan.resources.size).toBe(17);
  });

  it("names gaps when static-mesh-materials or provenance bUseBillBoard is absent from served data", async () => {
    const withoutMaterials = await servedFlameTileStore({ includeStaticMeshMaterials: false });
    stubResponses(withoutMaterials.responses);
    await expect(prepareNativeTileFlamePlan(withoutMaterials.tileManifest, withoutMaterials.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(staticMeshMaterialsResourceAbsentReason);

    const withoutBillboard = await servedFlameTileStore({ includeBillboardTag: false });
    stubResponses(withoutBillboard.responses);
    await expect(prepareNativeTileFlamePlan(withoutBillboard.tileManifest, withoutBillboard.flameModelArchive, new AbortController().signal))
      .rejects.toThrow(nativeFlameBillboardTagMissingReason);
  });

  it("spawns placements on chunk load, disposes them on chunk unload, and matches manifest counts across 187 placements", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const makeChunk = (chunkId: string, startActor: number, count: number, yawRadians: number): NativeTileFlameChunk => ({
      cellId: `20_20/${chunkId}`, tileId: "20_20", chunkId, tileManifest: store.tileManifest, tileManifestSha256: store.tileManifestSha256,
      modelArchive: store.flameModelArchive,
      instances: Array.from({ length: count }, (_, offset) => createTileFlameInstance(
        scene, slotMaterials, startActor + offset, yawPlacementMatrix(120 + offset, -33, 940 + startActor * 0.01, 0.7, yawRadians),
      )),
    });
    const chunk13 = makeChunk("chunk-1-3", 1922, 12, 0);
    const chunk21 = makeChunk("chunk-2-1", 2000, 86, Math.PI);
    const chunk11 = makeChunk("chunk-1-1", 3000, 89, Math.PI * 0.5);
    const resident = new Map<string, NativeTileFlameChunk>([[chunk13.cellId, chunk13]]);
    const listeners = new Set<NativeTileFlameChunkListener>();
    const tileFlames: NativeTileFlameSource = {
      tileId: "20_20", manifestSha256: store.tileManifestSha256,
      declaredPlacementIds: [...chunk13.instances, ...chunk21.instances, ...chunk11.instances].map(instance => instance.source.id),
      tileManifest: store.tileManifest, flameModelArchive: store.flameModelArchive,
      residentChunks: () => [...resident.values()],
      subscribeChunkEvents: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    };
    const section = { manifestSha256: store.tileManifestSha256, manifest: { models: [], placements: [] }, tileFlames, dispose: vi.fn() } as unknown as NativeSection;

    const owner = await createNativeFlamePresentation(scene, section, new AbortController().signal);
    presentations.push(owner);
    expect(owner.inspect()).toMatchObject({
      status: "ready", failure: null, archiveSha256: store.flameModelArchive.archiveSha256,
      placementCounts: { declared: 12, eligible: 12, active: 12, skipped: 0, released: 0 },
      materials: { bindingCounts: { requested: 24, active: 24, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 },
    });
    owner.update({ textureSeconds: 0.21, fadeSeconds: 0.8 }, [19172, 79583, -4295]);
    expect(owner.inspect().materials?.current.frameIndex).toBe(6);

    resident.set(chunk21.cellId, chunk21);
    for (const listener of listeners) listener.chunkLoaded(chunk21);
    resident.set(chunk11.cellId, chunk11);
    for (const listener of listeners) listener.chunkLoaded(chunk11);
    const full = owner.inspect();
    expect(full.placementCounts).toEqual({ declared: 187, eligible: 187, active: 187, skipped: 0, released: 0 });
    expect(full.materials).toMatchObject({ bindingCounts: { requested: 374, active: 374, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 });
    expect(full.billboards.reduce((sum, billboard) => sum + billboard.bindingCounts.active, 0)).toBe(187);

    resident.delete(chunk21.cellId);
    for (const listener of listeners) listener.chunkDisposed(chunk21.cellId);
    const afterUnload = owner.inspect();
    expect(afterUnload.placementCounts).toEqual({ declared: 101, eligible: 101, active: 101, skipped: 0, released: 0 });
    expect(afterUnload.materials).toMatchObject({ bindingCounts: { requested: 202, active: 202, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 });
    expect(afterUnload.billboards.reduce((sum, billboard) => sum + billboard.bindingCounts.active, 0)).toBe(101);
    for (const instance of chunk21.instances) {
      expect(instance.copy.rootNodes[0]!.parent).toBe(instance.root);
      expect(instance.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
    }

    resident.set(chunk21.cellId, chunk21);
    for (const listener of listeners) listener.chunkLoaded(chunk21);
    expect(owner.inspect().placementCounts).toEqual({ declared: 187, eligible: 187, active: 187, skipped: 0, released: 0 });
    owner.dispose();
    expect(owner.inspect().disposed).toBe(true);
    for (const instance of [...chunk13.instances, ...chunk21.instances, ...chunk11.instances]) {
      expect(instance.copy.rootNodes[0]!.parent).toBe(instance.root);
      expect(instance.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
    }
  });

  it("collects flame declarations from chunk manifests and skips unsupported billboard transforms without failing valid flames", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const declarations = tileFlameDeclarations([
      { models: [{ id: nativeFlameModelId, archive: store.flameModelArchive.archive, archiveSha256: store.flameModelArchive.archiveSha256,
        vertexStreams: { status: "gap", reason: "static-mesh-vertex-streams-unstaged" },
        placements: [
          { id: "interlude:20_20.StaticMeshActor10", modelId: nativeFlameModelId, sourceActor: "20_20.StaticMeshActor10", exportIndex: 10,
            sourceMesh: nativeFlameSourceMesh, matrix: yawPlacementMatrix(1, 2, 3, 0.5, 0), materialOverrides: [], collision: {},
            vertexStreams: { status: "gap", reason: "static-mesh-vertex-streams-unstaged" } },
        ] }] },
    ]);
    expect(declarations).toEqual({ flameModelArchive: store.flameModelArchive, declaredPlacementIds: ["interlude:20_20.StaticMeshActor10"] });

    const slotMaterials = createTileFlameMaterialsPair(scene);
    const valid = createTileFlameInstance(scene, slotMaterials, 10, yawPlacementMatrix(10, 0, 20, 0.5, 0));
    const nonUniform = createTileFlameInstance(scene, slotMaterials, 11, [0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, 12, 0, 20, 1]);
    const tileFlames: NativeTileFlameSource = {
      tileId: "20_20", manifestSha256: store.tileManifestSha256, declaredPlacementIds: [valid.source.id, nonUniform.source.id],
      tileManifest: store.tileManifest, flameModelArchive: store.flameModelArchive,
      residentChunks: () => [{ cellId: "20_20/chunk-1-1", tileId: "20_20", chunkId: "chunk-1-1", tileManifest: store.tileManifest,
        tileManifestSha256: store.tileManifestSha256, modelArchive: store.flameModelArchive, instances: [valid, nonUniform] }],
      subscribeChunkEvents: () => () => {},
    };
    const owner = await createNativeFlamePresentation(scene, { manifestSha256: store.tileManifestSha256, manifest: { models: [], placements: [] }, tileFlames, dispose: vi.fn() } as unknown as NativeSection, new AbortController().signal);
    presentations.push(owner);
    expect(owner.inspect().placementCounts).toEqual({ declared: 2, eligible: 1, active: 1, skipped: 1, released: 0 });
    expect(owner.inspect().placements.find(entry => entry.placementId === nonUniform.source.id)?.reason).toContain("tile-flame-billboard-unsupported");
    expect(nonUniform.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
  });

  it("leaves Default_Flame01 meshes out of staticMeshBinding so nativeFlamePresentation owns their materials exclusively", async () => {
    provideDayNightTimeOfDay(scene);
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const flame = createTileFlameInstance(scene, slotMaterials, 1495, yawPlacementMatrix(190, -43, 798, 0.7, Math.PI));
    const systems = await attachNativeTileSystems(scene, store.tileManifest, {
      viewFogRole: "view-tile", initialChunks: [{ chunkId: "chunk-2-1", bspChunk: null, instances: [flame], terrainMeshes: [] }], drawLimitRules: [],
    }, new AbortController().signal, () => false);
    expect(flame.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
    systems.dispose();
  });
});
