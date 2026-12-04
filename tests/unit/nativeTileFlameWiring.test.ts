import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { loadNativeSliceWorld } from "../../src/runtime/loadNativeSliceWorld";
import { readSandboxWorldEntry } from "../../src/world/sandboxWorldEntry";
import { createNativeFlamePresentation, type NativeFlamePresentation } from "../../src/scene/world/nativeFlamePresentation";
import type { NativeTileFlameChunk, NativeTileFlameSource } from "../../src/scene/world/nativeTileFlamePlan";
import type { NativeSection } from "../../src/scene/world/nativeWorldGeometry";
import { staticMeshMaterialsResourceAbsentReason } from "../../src/scene/world/staticMeshLibraryMaterials";
import {
  createTileFlameInstance, createTileFlameMaterialsPair, servedFlameTileStore, yawPlacementMatrix,
} from "../support/nativeTileFlameFixture";
import { noStaticPlacementIds } from "../../src/scene/world/nativeTileStaticPlacements";

type TileFlameChunkListener = Parameters<NativeTileFlameSource["subscribeChunkEvents"]>[0];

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
    vi.useRealTimers();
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

  function makeTileSection(tileFlames: NativeTileFlameSource, manifestSha256: string, tileId = "20_20"): NativeSection {
    return {
      manifestSha256,
      manifest: { kind: "native-tile-runtime", tileId, models: [], placements: [] },
      tileFlames, terrainMeshes: [], spawnCandidate: new Vector3(0, 0, 0),
      minimum: new Vector3(-1, -1, -1), maximum: new Vector3(1, 1, 1),
      inspection: () => ({ materialFailure: null }), dispose: vi.fn(),
    } as unknown as NativeSection;
  }

  it("tracks declared counts separately from resident counts across chunk load, unload and reload of 187 placements", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const makeChunk = (chunkId: string, startActor: number, count: number, yawUnits: number): NativeTileFlameChunk => ({
      cellId: `20_20/${chunkId}`, tileId: "20_20",
      instances: Array.from({ length: count }, (_, offset) => createTileFlameInstance(
        scene, slotMaterials, startActor + offset, yawPlacementMatrix(120 + offset, -33, 940 + startActor * 0.01, 0.7, yawUnits),
      )),
    });
    const chunk13 = makeChunk("chunk-1-3", 1922, 12, 0);
    const chunk21 = makeChunk("chunk-2-1", 2000, 86, 32768);
    const chunk11 = makeChunk("chunk-1-1", 3000, 89, 16384);
    const allDeclaredIds = [...chunk13.instances, ...chunk21.instances, ...chunk11.instances].map(instance => instance.source.id);
    const resident = new Map<string, NativeTileFlameChunk>([[chunk13.cellId, chunk13]]);
    const listeners = new Set<TileFlameChunkListener>();
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => allDeclaredIds,
      tileSource: tileId => tileId === "20_20" ? { kind: "source", tileId, tileManifest: store.tileManifest, flameModelArchive: store.flameModelArchive } : { kind: "absent" },
      residentChunks: () => [...resident.values()],
      subscribeChunkEvents: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      releaseToStaticMeshMaterials: vi.fn(),
    };

    const owner = await createNativeFlamePresentation(scene, makeTileSection(tileFlames, store.tileManifestSha256), new AbortController().signal);
    presentations.push(owner);
    expect(owner.inspect()).toMatchObject({
      status: "ready", gap: null, failure: null, archiveSha256: store.flameModelArchive.archiveSha256,
      graphSha256: null, slotGraphSha256s: ["a".repeat(64), "b".repeat(64)],
      placementCounts: { declared: 187, eligible: 12, active: 12, skipped: 0, released: 0 },
      materials: { bindingCounts: { requested: 24, active: 24, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 },
    });
    owner.update({ textureSeconds: 0.21, fadeSeconds: 0.8 }, [19172, 79583, -4295]);
    expect(owner.inspect().materials?.current.frameIndex).toBe(6);

    resident.set(chunk21.cellId, chunk21);
    for (const listener of listeners) listener.chunkLoaded(chunk21);
    resident.set(chunk11.cellId, chunk11);
    for (const listener of listeners) listener.chunkLoaded(chunk11);
    expect(owner.inspect().placementCounts).toEqual({ declared: 187, eligible: 187, active: 187, skipped: 0, released: 0 });
    expect(owner.inspect().materials).toMatchObject({ bindingCounts: { requested: 374, active: 374, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 });
    expect(owner.inspect().billboards.reduce((sum, billboard) => sum + billboard.bindingCounts.active, 0)).toBe(187);

    resident.delete(chunk21.cellId);
    for (const listener of listeners) listener.chunkDisposed(chunk21.cellId);
    expect(owner.inspect().placementCounts).toEqual({ declared: 187, eligible: 101, active: 101, skipped: 0, released: 0 });
    expect(owner.inspect().materials).toMatchObject({ bindingCounts: { requested: 202, active: 202, skipped: 0, released: 0 }, textureCount: 17, materialCount: 2 });
    for (const instance of chunk21.instances) {
      expect(instance.copy.rootNodes[0]!.parent).toBe(instance.root);
      expect(instance.root.getChildMeshes().map(mesh => mesh.material)).toEqual(slotMaterials);
    }

    resident.set(chunk21.cellId, chunk21);
    for (const listener of listeners) listener.chunkLoaded(chunk21);
    expect(owner.inspect().placementCounts).toEqual({ declared: 187, eligible: 187, active: 187, skipped: 0, released: 0 });
    owner.dispose();
    expect(owner.inspect().disposed).toBe(true);
  });

  it("handles chunk unload and mesh disposal while startup binding is awaiting shader readiness without false errors", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const chunkA: NativeTileFlameChunk = {
      cellId: "20_20/chunk-1-3", tileId: "20_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 1922, yawPlacementMatrix(120, -33, 940, 0.4, 0))],
    };
    const chunkB: NativeTileFlameChunk = {
      cellId: "20_20/chunk-2-1", tileId: "20_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 1495, yawPlacementMatrix(190, -43, 798, 0.7, 32768))],
    };
    const resident = new Map<string, NativeTileFlameChunk>([[chunkA.cellId, chunkA], [chunkB.cellId, chunkB]]);
    const listeners = new Set<TileFlameChunkListener>();
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => [chunkA.instances[0]!.source.id, chunkB.instances[0]!.source.id],
      tileSource: tileId => tileId === "20_20" ? { kind: "source", tileId, tileManifest: store.tileManifest, flameModelArchive: store.flameModelArchive } : { kind: "absent" },
      residentChunks: () => [...resident.values()],
      subscribeChunkEvents: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      releaseToStaticMeshMaterials: vi.fn(),
    };
    let notifyWait!: () => void;
    const waiting = new Promise<void>(resolve => { notifyWait = resolve; });
    vi.mocked(ShaderMaterial.prototype.isReady).mockImplementationOnce(() => {
      vi.useFakeTimers(); notifyWait(); return false;
    });
    const pending = createNativeFlamePresentation(scene, makeTileSection(tileFlames, store.tileManifestSha256), new AbortController().signal);
    await waiting;
    resident.delete(chunkA.cellId);
    for (const listener of listeners) listener.chunkDisposed(chunkA.cellId);
    chunkA.instances[0]!.copy.dispose(); chunkA.instances[0]!.root.dispose();
    resident.delete(chunkB.cellId);
    for (const listener of listeners) listener.chunkDisposed(chunkB.cellId);
    await vi.advanceTimersByTimeAsync(16);
    const owner = await pending;
    presentations.push(owner);
    expect(owner.inspect()).toMatchObject({ status: "ready", failure: null, placementCounts: { declared: 2, active: 0, released: 0 } });
    expect(owner.inspect().materials?.errors).toEqual([]);

    resident.set(chunkB.cellId, chunkB);
    for (const listener of listeners) listener.chunkLoaded(chunkB);
    expect(owner.inspect().placementCounts).toEqual({ declared: 2, eligible: 1, active: 1, skipped: 0, released: 0 });
  });

  it("skips disposed roots, wrong-class roots, and metadata mismatches with distinct reasons while keeping healthy placements active", async () => {
    const store = await servedFlameTileStore();
    stubResponses(store.responses);
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const disposedFlame = createTileFlameInstance(scene, slotMaterials, 1922, yawPlacementMatrix(120, -33, 940, 0.4, 0));
    disposedFlame.copy.dispose();
    disposedFlame.root.dispose();
    const wrongClassFlame = createTileFlameInstance(scene, slotMaterials, 1923, yawPlacementMatrix(121, -33, 940, 0.4, 0));
    const meshRoot = MeshBuilder.CreateBox("wrong-class-root", { size: 1 }, scene);
    meshRoot.metadata = { nativePlacement: wrongClassFlame.source };
    const wrongClassInstance = { ...wrongClassFlame, root: meshRoot };
    const metadataMismatchFlame = createTileFlameInstance(scene, slotMaterials, 1924, yawPlacementMatrix(122, -33, 940, 0.4, 0));
    metadataMismatchFlame.root.metadata = { nativePlacement: { ...metadataMismatchFlame.source, id: "interlude:20_20.Other" } };
    const healthyFlame = createTileFlameInstance(scene, slotMaterials, 1925, yawPlacementMatrix(123, -33, 940, 0.4, 0));
    const instances = [disposedFlame, wrongClassInstance, metadataMismatchFlame, healthyFlame];
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => instances.map(entry => entry.source.id),
      tileSource: tileId => tileId === "20_20" ? { kind: "source", tileId, tileManifest: store.tileManifest, flameModelArchive: store.flameModelArchive } : { kind: "absent" },
      residentChunks: () => [{ cellId: "20_20/chunk-1-3", tileId: "20_20", instances }],
      subscribeChunkEvents: () => () => {},
      releaseToStaticMeshMaterials: vi.fn(),
    };
    const owner = await createNativeFlamePresentation(scene, makeTileSection(tileFlames, store.tileManifestSha256), new AbortController().signal);
    presentations.push(owner);
    expect(owner.inspect().status).toBe("ready");
    expect(owner.inspect().placementCounts).toEqual({ declared: 4, eligible: 1, active: 1, skipped: 3, released: 0 });
    expect(owner.inspect().placements).toEqual([
      expect.objectContaining({ placementId: disposedFlame.source.id, status: "skipped", reason: "placement-root-disposed" }),
      expect.objectContaining({ placementId: wrongClassFlame.source.id, status: "skipped", reason: "placement-root-class-unsupported" }),
      expect.objectContaining({ placementId: metadataMismatchFlame.source.id, status: "skipped", reason: "placement-source-metadata-differs" }),
      expect.objectContaining({ placementId: healthyFlame.source.id, status: "active", reason: null }),
    ]);
  });

  it("handles neighbour absent/malformed listing gaps, chunk unloads during pending checks, and routes neighbour HTTP failures to fail", async () => {
    const startStore = await servedFlameTileStore({ tileId: "20_20" });
    const compatibleNeighbour = await servedFlameTileStore({ tileId: "19_20" });
    const incompatibleNeighbour = await servedFlameTileStore({ tileId: "21_21", includeStaticMeshMaterials: false });
    const malformedNeighbour = await servedFlameTileStore({
      tileId: "21_20", mutateStaticMeshMaterialsListing: listing => { listing.kind = "invalid-kind"; },
    });
    const failingNeighbour = await servedFlameTileStore({ tileId: "19_21" });
    const combinedResponses = new Map([
      ...startStore.responses, ...compatibleNeighbour.responses, ...incompatibleNeighbour.responses,
      ...malformedNeighbour.responses, ...failingNeighbour.responses,
    ]);
    let release19Check!: () => void;
    const hold19Check = new Promise<void>(resolve => { release19Check = resolve; });
    const listing19 = compatibleNeighbour.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!.manifest;
    const listing1921 = failingNeighbour.tileManifest.resources.find(resource => resource.kind === "static-mesh-materials")!.manifest;
    stubResponses(combinedResponses, async url => {
      if (url === listing19) await hold19Check;
      if (url === listing1921) return new Response("server error", { status: 500 });
      return null;
    });
    const slotMaterials = createTileFlameMaterialsPair(scene);
    const chunk20: NativeTileFlameChunk = {
      cellId: "20_20/chunk-2-1", tileId: "20_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 1495, yawPlacementMatrix(190, -43, 798, 0.7, 32768), "20_20")],
    };
    const chunk19Transient: NativeTileFlameChunk = {
      cellId: "19_20/chunk-3-0", tileId: "19_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 500, yawPlacementMatrix(-20, -43, 798, 0.7, 5640), "19_20")],
    };
    const chunk19: NativeTileFlameChunk = {
      cellId: "19_20/chunk-3-1", tileId: "19_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 501, yawPlacementMatrix(-10, -43, 798, 0.7, 5640), "19_20")],
    };
    const chunk21: NativeTileFlameChunk = {
      cellId: "21_21/chunk-0-0", tileId: "21_21",
      instances: [createTileFlameInstance(scene, slotMaterials, 601, yawPlacementMatrix(400, -43, 1100, 0.7, 3032), "21_21")],
    };
    const chunk2120: NativeTileFlameChunk = {
      cellId: "21_20/chunk-0-0", tileId: "21_20",
      instances: [createTileFlameInstance(scene, slotMaterials, 651, yawPlacementMatrix(400, -43, 798, 0.7, 0), "21_20")],
    };
    const chunk1921: NativeTileFlameChunk = {
      cellId: "19_21/chunk-0-0", tileId: "19_21",
      instances: [createTileFlameInstance(scene, slotMaterials, 701, yawPlacementMatrix(-10, -43, 1100, 0.7, 0), "19_21")],
    };
    const resident = new Map<string, NativeTileFlameChunk>([[chunk20.cellId, chunk20]]);
    const listeners = new Set<TileFlameChunkListener>();
    const releaseSpy = vi.fn();
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => [chunk20, chunk19Transient, chunk19, chunk21, chunk2120, chunk1921].map(entry => entry.instances[0]!.source.id),
      tileSource: tileId => tileId === "20_20"
        ? { kind: "source", tileId, tileManifest: startStore.tileManifest, flameModelArchive: startStore.flameModelArchive }
        : tileId === "19_20"
          ? { kind: "source", tileId, tileManifest: compatibleNeighbour.tileManifest, flameModelArchive: compatibleNeighbour.flameModelArchive }
          : tileId === "21_21"
            ? { kind: "source", tileId, tileManifest: incompatibleNeighbour.tileManifest, flameModelArchive: incompatibleNeighbour.flameModelArchive }
            : tileId === "21_20"
              ? { kind: "source", tileId, tileManifest: malformedNeighbour.tileManifest, flameModelArchive: malformedNeighbour.flameModelArchive }
              : tileId === "19_21"
                ? { kind: "source", tileId, tileManifest: failingNeighbour.tileManifest, flameModelArchive: failingNeighbour.flameModelArchive }
                : { kind: "absent" },
      residentChunks: () => [...resident.values()],
      subscribeChunkEvents: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      releaseToStaticMeshMaterials: releaseSpy,
    };

    const owner = await createNativeFlamePresentation(scene, makeTileSection(tileFlames, startStore.tileManifestSha256), new AbortController().signal);
    presentations.push(owner);
    resident.set(chunk19Transient.cellId, chunk19Transient);
    for (const listener of listeners) listener.chunkLoaded(chunk19Transient);
    expect(owner.inspect().pendingTileCheckCount).toBe(1);
    resident.delete(chunk19Transient.cellId);
    for (const listener of listeners) listener.chunkDisposed(chunk19Transient.cellId);
    expect(owner.inspect().pendingTileCheckCount).toBe(0);
    release19Check();
    await Promise.resolve();
    expect(owner.inspect().placementCounts.active).toBe(1);

    resident.set(chunk19.cellId, chunk19);
    for (const listener of listeners) listener.chunkLoaded(chunk19);
    await vi.waitFor(() => expect(owner.inspect().placementCounts.active).toBe(2));
    expect(releaseSpy).not.toHaveBeenCalled();

    resident.set(chunk21.cellId, chunk21);
    for (const listener of listeners) listener.chunkLoaded(chunk21);
    await vi.waitFor(() => expect(releaseSpy).toHaveBeenCalledWith("21_21"));
    expect(owner.inspect().tileGaps).toEqual([{ tileId: "21_21", reason: staticMeshMaterialsResourceAbsentReason }]);
    expect(owner.inspect().status).toBe("ready");

    resident.set(chunk2120.cellId, chunk2120);
    for (const listener of listeners) listener.chunkLoaded(chunk2120);
    await vi.waitFor(() => expect(releaseSpy).toHaveBeenCalledWith("21_20"));
    expect(owner.inspect().tileGaps).toContainEqual({ tileId: "21_20", reason: expect.stringContaining("static-mesh-materials-invalid:") });
    expect(owner.inspect().status).toBe("ready");

    resident.set(chunk1921.cellId, chunk1921);
    for (const listener of listeners) listener.chunkLoaded(chunk1921);
    await vi.waitFor(() => expect(owner.inspect().status).toBe("failed"));
    expect(owner.inspect().failure).toContain("HTTP 500");
    expect(releaseSpy).toHaveBeenCalledWith();
  });

  it("keeps a required world playable on a tile flame plan gap and releases deferred flames on preview-off and runtime flames.fail", async () => {
    const gapStore = await servedFlameTileStore({ includeStaticMeshMaterials: false });
    stubResponses(gapStore.responses);
    const camera = new ArcRotateCamera("Test camera", 0, 1, 10, Vector3.Zero(), scene);
    const releaseOnGap = vi.fn();
    const gapTileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => ["interlude:20_20.StaticMeshActor1495"],
      tileSource: tileId => tileId === "20_20" ? { kind: "source", tileId, tileManifest: gapStore.tileManifest, flameModelArchive: gapStore.flameModelArchive } : { kind: "absent" },
      residentChunks: () => [], subscribeChunkEvents: () => () => {},
      releaseToStaticMeshMaterials: releaseOnGap,
    };
    const gapWorld = await loadNativeSliceWorld(scene, camera, { playerProfileId: "fighter", origin: Vector3.Zero() },
      async () => ({ section: makeTileSection(gapTileFlames, gapStore.tileManifestSha256), loadCollisionCells: async () => null, staticPlacementIdOf: noStaticPlacementIds, release: () => {} }),
      new AbortController().signal, { requireWorld: true, worldEntry: readSandboxWorldEntry(""), validateLifetime: () => {} });
    expect(gapWorld.worldFailure).toBeUndefined();
    expect(gapWorld.flames.failure).toBeUndefined();
    expect(gapWorld.flames.gap).toContain(staticMeshMaterialsResourceAbsentReason);
    expect(releaseOnGap).toHaveBeenCalled();
    gapWorld.release();

    const releaseOnDisabled = vi.fn();
    const disabledTileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => ["interlude:20_20.StaticMeshActor1495"],
      tileSource: () => ({ kind: "absent" }), residentChunks: () => [], subscribeChunkEvents: () => () => {},
      releaseToStaticMeshMaterials: releaseOnDisabled,
    };
    const disabledWorld = await loadNativeSliceWorld(scene, camera, { playerProfileId: "fighter", origin: Vector3.Zero(), flamePreviewEnabled: false },
      async () => ({ section: makeTileSection(disabledTileFlames, gapStore.tileManifestSha256), loadCollisionCells: async () => null, staticPlacementIdOf: noStaticPlacementIds, release: () => {} }),
      new AbortController().signal, { requireWorld: true, worldEntry: readSandboxWorldEntry(""), validateLifetime: () => {} });
    expect(releaseOnDisabled).toHaveBeenCalledOnce();
    disabledWorld.release();

    const validStore = await servedFlameTileStore();
    stubResponses(validStore.responses);
    const releaseOnRuntimeFail = vi.fn();
    const runtimeTileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => ["interlude:20_20.StaticMeshActor1495"],
      tileSource: tileId => tileId === "20_20" ? { kind: "source", tileId, tileManifest: validStore.tileManifest, flameModelArchive: validStore.flameModelArchive } : { kind: "absent" },
      residentChunks: () => [], subscribeChunkEvents: () => () => {},
      releaseToStaticMeshMaterials: releaseOnRuntimeFail,
    };
    const runtimeWorld = await loadNativeSliceWorld(scene, camera, { playerProfileId: "fighter", origin: Vector3.Zero() },
      async () => ({ section: makeTileSection(runtimeTileFlames, validStore.tileManifestSha256), loadCollisionCells: async () => null, staticPlacementIdOf: noStaticPlacementIds, release: () => {} }),
      new AbortController().signal, { requireWorld: true, worldEntry: readSandboxWorldEntry(""), validateLifetime: () => {} });
    expect(releaseOnRuntimeFail).not.toHaveBeenCalled();
    runtimeWorld.flames.fail(new Error("Clock failure"));
    expect(releaseOnRuntimeFail).toHaveBeenCalledOnce();
    runtimeWorld.release();
  });
});
