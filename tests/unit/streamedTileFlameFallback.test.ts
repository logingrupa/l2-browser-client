import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Scene } from "@babylonjs/core/scene";
import { attachNativeTileSystems } from "../../src/scene/world/attachNativeTileSystems";
import { createStreamedTileSystems } from "../../src/scene/world/streamedTileSystems";
import type { TileLightingRuntimeInspection } from "../../src/scene/world/lighting/attachTileLighting";
import type { LoadedTileResidencyChunk } from "../../src/scene/world/loadResidencyChunk";
import type { NativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import {
  createTileFlameInstance, createTileFlameMaterialsPair, servedFlameTileStore, yawPlacementMatrix,
} from "../support/nativeTileFlameFixture";
import { provideDayNightTimeOfDay } from "../support/worldTimeOfDayFixture";

vi.mock("../../src/scene/world/lighting/loadTileLighting", async () => {
  const { tileLightingModel } = await import("../support/tileLightingFixture");
  return { loadTileLighting: async () => tileLightingModel() };
});

const lightingSha256 = "d".repeat(64);

function withLightingResource(manifest: NativeTileManifest): NativeTileManifest {
  return {
    ...manifest,
    resources: [
      ...manifest.resources,
      {
        kind: "lighting", manifest: `/l2/maps/${lightingSha256}/native-tile-lighting/asset.json`,
        manifestSha256: lightingSha256, manifestBytes: 100,
      },
    ],
  };
}

describe("deferred tile flame fallback ownership", () => {
  let engine: NullEngine, scene: Scene;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    provideDayNightTimeOfDay(scene);
    vi.spyOn(ShaderMaterial.prototype, "isReady").mockReturnValue(true);
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubResponses(responses: ReadonlyMap<string, Uint8Array<ArrayBuffer>>, override?: (url: string) => Response | null | Promise<Response | null>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const custom = override ? await override(url) : null;
      if (custom !== null) return custom;
      const body = responses.get(url);
      return new Response(body?.slice().buffer ?? "missing", { status: body ? 200 : 404 });
    }));
  }

  it("defers flames in attachNativeTileSystems, binds static-mesh library materials on release, removes #flames on removeChunk, and records fallback failures", async () => {
    const store = await servedFlameTileStore({ tileId: "20_20" });
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const flame = createTileFlameInstance(scene, slotMaterials, 1495, yawPlacementMatrix(190, -43, 798, 0.7, 32768));
    const systems = await attachNativeTileSystems(scene, withLightingResource(store.tileManifest), {
      viewFogRole: "view-tile",
      initialChunks: [{ chunkId: "chunk-2-1", bspChunk: null, instances: [flame], terrainMeshes: [] }],
      drawLimitRules: [], deferFlameMaterials: true,
    }, new AbortController().signal, () => false);

    expect(flame.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
    expect((systems.lighting.inspection() as TileLightingRuntimeInspection).staticMeshSlots.meshCount).toBe(0);
    expect((systems.lighting.inspection() as TileLightingRuntimeInspection).hourly.staticMeshVisibility.placementCount).toBe(1);

    await systems.releaseDeferredFlameMaterials(vi.fn());
    const afterReleaseSlots = (systems.lighting.inspection() as TileLightingRuntimeInspection).staticMeshSlots;
    expect(afterReleaseSlots.meshCount).toBe(2);
    expect(afterReleaseSlots.statusCounts["library-compiled"]).toBe(2);
    for (const [slot, mesh] of flame.root.getChildMeshes().entries()) {
      expect(mesh.material).not.toBe(slotMaterials[slot]);
      expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    }

    systems.removeChunk("chunk-2-1");
    expect((systems.lighting.inspection() as TileLightingRuntimeInspection).staticMeshSlots.meshCount).toBe(0);
    systems.dispose();

    const failingStore = await servedFlameTileStore({ tileId: "20_20" });
    const failingProgramPath = `/l2/native-materials/${failingStore.slotProgramIds[0]}/program.json`;
    stubResponses(failingStore.responses, url => url === failingProgramPath ? new Response("error", { status: 500 }) : null);
    const failingFlame = createTileFlameInstance(scene, slotMaterials, 1496, yawPlacementMatrix(190, -43, 798, 0.7, 32768));
    const failingSystems = await attachNativeTileSystems(scene, withLightingResource(failingStore.tileManifest), {
      viewFogRole: "view-tile",
      initialChunks: [{ chunkId: "chunk-2-1", bspChunk: null, instances: [failingFlame], terrainMeshes: [] }],
      drawLimitRules: [], deferFlameMaterials: true,
    }, new AbortController().signal, () => false);
    const recordedFailure = vi.fn();
    await failingSystems.releaseDeferredFlameMaterials(recordedFailure);
    expect(recordedFailure).toHaveBeenCalledWith("chunk-2-1#flames", expect.objectContaining({ message: expect.stringContaining("answered 500") }));
    failingSystems.dispose();

    const racingStore = await servedFlameTileStore({ tileId: "20_20" });
    stubResponses(racingStore.responses);
    const racingSystems = await attachNativeTileSystems(scene, withLightingResource(racingStore.tileManifest), {
      viewFogRole: "view-tile", initialChunks: [], drawLimitRules: [], deferFlameMaterials: true,
    }, new AbortController().signal, () => false);
    const racingFlame = createTileFlameInstance(scene, slotMaterials, 1498, yawPlacementMatrix(190, -43, 798, 0.7, 32768));
    const realAddChunk = racingSystems.lighting.addChunk.bind(racingSystems.lighting);
    let rejectMainChunk!: (error: Error) => void;
    let mainChunkStarted!: () => void;
    const mainStarted = new Promise<void>(resolve => { mainChunkStarted = resolve; });
    vi.spyOn(racingSystems.lighting, "addChunk").mockImplementation(surfaces => {
      if (surfaces.chunkId === "chunk-1-3") {
        mainChunkStarted();
        return new Promise<void>((_, reject) => { rejectMainChunk = reject; });
      }
      return realAddChunk(surfaces);
    });
    const pendingMain = racingSystems.addChunk({ chunkId: "chunk-1-3", bspChunk: null, instances: [racingFlame], terrainMeshes: [] });
    await mainStarted;
    await racingSystems.releaseDeferredFlameMaterials(vi.fn());
    expect((racingSystems.lighting.inspection() as TileLightingRuntimeInspection).staticMeshSlots.meshCount).toBe(2);
    rejectMainChunk(new Error("main lighting failed"));
    await expect(pendingMain).rejects.toThrow("main lighting failed");
    expect((racingSystems.lighting.inspection() as TileLightingRuntimeInspection).staticMeshSlots.meshCount).toBe(0);
    racingSystems.dispose();
  });

  it("supports per-tile release, all-tile release, release during tile adoption, and failure recording in createStreamedTileSystems", async () => {
    const store20 = await servedFlameTileStore({ tileId: "20_20" });
    const store19 = await servedFlameTileStore({ tileId: "19_20" });
    const store21 = await servedFlameTileStore({ tileId: "21_21" });
    const manifests = new Map<string, NativeTileManifest>([
      ["20_20", withLightingResource(store20.tileManifest)],
      ["19_20", withLightingResource(store19.tileManifest)],
      ["21_21", withLightingResource(store21.tileManifest)],
    ]);
    const combined = new Map([...store20.responses, ...store19.responses, ...store21.responses]);
    let release19Fetch!: () => void;
    const hold19 = new Promise<void>(resolve => { release19Fetch = resolve; });
    const listing19 = store19.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!.manifest;
    let heldOnce = false;
    stubResponses(combined, async url => {
      if (url === listing19 && !heldOnce) { heldOnce = true; await hold19; }
      return null;
    });

    const slotMaterials = createTileFlameMaterialsPair(scene);
    const flame20 = createTileFlameInstance(scene, slotMaterials, 1495, yawPlacementMatrix(190, -43, 798, 0.7, 32768), "20_20");
    const flame19 = createTileFlameInstance(scene, slotMaterials, 501, yawPlacementMatrix(-10, -43, 798, 0.7, 5640), "19_20");
    const flame21 = createTileFlameInstance(scene, slotMaterials, 601, yawPlacementMatrix(400, -43, 1100, 0.7, 3032), "21_21");
    const makeLoaded = (flame: typeof flame20): LoadedTileResidencyChunk => ({
      bspChunk: null, instances: [flame], terrainMeshes: [], terrain: null, chunkManifest: { models: [] },
    } as unknown as LoadedTileResidencyChunk);

    const streamed = createStreamedTileSystems({
      scene, selectedTileId: "20_20", signal: new AbortController().signal, drawLimitRules: [], deferFlameMaterials: true,
      manifestOf: tileId => manifests.get(tileId)!, isDisposed: () => scene.isDisposed,
    });
    streamed.chunkLoaded({ chunk: { cellId: "20_20:chunk-2-1", tileId: "20_20", chunkId: "chunk-2-1" } as never, loaded: makeLoaded(flame20) });
    await streamed.attachSelectedTile();
    expect(flame20.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);

    streamed.chunkLoaded({ chunk: { cellId: "19_20:chunk-1-1", tileId: "19_20", chunkId: "chunk-1-1" } as never, loaded: makeLoaded(flame19) });
    streamed.releaseDeferredFlameMaterials("19_20");
    release19Fetch();
    await vi.waitFor(() => {
      for (const mesh of flame19.root.getChildMeshes()) expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    });
    expect(flame20.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);

    streamed.releaseDeferredFlameMaterials();
    await vi.waitFor(() => {
      for (const mesh of flame20.root.getChildMeshes()) expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    });

    streamed.chunkLoaded({ chunk: { cellId: "21_21:chunk-1-1", tileId: "21_21", chunkId: "chunk-1-1" } as never, loaded: makeLoaded(flame21) });
    await vi.waitFor(() => {
      for (const mesh of flame21.root.getChildMeshes()) expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    });
    streamed.dispose();

    const failProgramPath = `/l2/native-materials/${store20.slotProgramIds[0]}/program.json`;
    stubResponses(store20.responses, url => url === failProgramPath ? new Response("error", { status: 500 }) : null);
    const failFlame = createTileFlameInstance(scene, slotMaterials, 1497, yawPlacementMatrix(190, -43, 798, 0.7, 32768), "20_20");
    const failingStreamed = createStreamedTileSystems({
      scene, selectedTileId: "20_20", signal: new AbortController().signal, drawLimitRules: [], deferFlameMaterials: true,
      manifestOf: () => manifests.get("20_20")!, isDisposed: () => scene.isDisposed,
    });
    const failingResidentChunk = { chunk: { cellId: "20_20:chunk-2-1", tileId: "20_20", chunkId: "chunk-2-1" } as never, loaded: makeLoaded(failFlame) };
    failingStreamed.chunkLoaded(failingResidentChunk);
    await failingStreamed.attachSelectedTile();
    failingStreamed.releaseDeferredFlameMaterials("20_20");
    await vi.waitFor(() => {
      expect(failingStreamed.inspection("20_20")?.chunkFailures).toContainEqual({
        chunkId: "chunk-2-1#flames", reason: expect.stringContaining("answered 500"),
      });
    });
    failingStreamed.chunkDisposed(failingResidentChunk);
    expect(failingStreamed.inspection("20_20")?.chunkFailures).toEqual([]);
    failingStreamed.dispose();
  });
});
