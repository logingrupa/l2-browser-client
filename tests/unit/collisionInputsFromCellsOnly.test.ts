import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import {
  createNativeTileChunkResidency, type LoadedResidencyChunk, type NativeTileChunkResidency, type ResidencyChunk, type ResidencyChunkCollision,
} from "../../src/scene/world/nativeTileChunkResidency";
import { WorldResidencyError, type WorldResidencySettings } from "../../src/scene/world/worldResidencyRing";
import type { WorldPosition } from "../../src/world/sourceFrame";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { collisionTileArrays, emptyChunkArrays, wallTreeArrays } from "../fixtures/movement/movementCollisionFixtures";

const tileId = "90_90";
const chunkEdgeMetres = 10;
const chunkEdgeSourceUnits = 1000;
const settings: WorldResidencySettings = { visualRadiusMetres: 10, collisionRadiusMetres: 20, retainRadiusMetres: 30, lodCullDistanceMetres: 10 };
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

function residencyChunk(column: number, row = 0): ResidencyChunk {
  const chunkId = `chunk-${column}-${row}`;
  return { tileId, chunkId, cellId: `${tileId}/${chunkId}`,
    footprint: { minimumX: column * chunkEdgeMetres, minimumZ: row * chunkEdgeMetres, maximumX: (column + 1) * chunkEdgeMetres, maximumZ: (row + 1) * chunkEdgeMetres },
    ownership: { minimumX: column * chunkEdgeSourceUnits, minimumY: row * chunkEdgeSourceUnits, maximumX: (column + 1) * chunkEdgeSourceUnits, maximumY: (row + 1) * chunkEdgeSourceUnits } };
}

interface PendingLoad<Result> {
  readonly signal: AbortSignal;
  resolve(result: Result): void;
  reject(error: Error): void;
}

function recordingCollisionWorld(events: string[]) {
  const world = createCollisionWorld();
  const argumentsSeen: unknown[] = [];
  const recorded: CollisionWorld = {
    ...world,
    requireCell(cellId, ownership) { events.push(`requireCell:${cellId}`); argumentsSeen.push(ownership); world.requireCell(cellId, ownership); },
    addCell(cellId, cell) { events.push(`addCell:${cellId}`); argumentsSeen.push(cell); world.addCell(cellId, cell); },
    removeCell(cellId) { events.push(`removeCell:${cellId}`); world.removeCell(cellId); },
    setCollisionTile(tile) { events.push(`setCollisionTile:${tile.tileId}`); argumentsSeen.push(tile); world.setCollisionTile(tile); },
  };
  return { world: recorded, argumentsSeen };
}

interface HarnessOptions {
  readonly collisionsWait?: boolean;
}

function chunkCollision(cellId: string): ResidencyChunkCollision {
  return { collisionCell: decodeNativeTileCollisionCell(readCollisionFixturePayload(emptyChunkArrays()), { cellId, tileId }),
    collisionTile: decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays(wallTreeArrays())), tileId) };
}

function residencyHarness(columns: readonly number[], focusX: number, harnessOptions: HarnessOptions = {}) {
  return residencyHarnessForChunks(columns.map(column => residencyChunk(column)), { x: focusX, y: 0, z: chunkEdgeMetres / 2 }, harnessOptions);
}

async function residencyHarnessForChunks(chunks: readonly ResidencyChunk[], initialFocus: WorldPosition, harnessOptions: HarnessOptions = {}) {
  const engine = new NullEngine(), scene = new Scene(engine);
  const events: string[] = [];
  const { world, argumentsSeen } = recordingCollisionWorld(events);
  const pending = new Map<string, PendingLoad<LoadedResidencyChunk>>();
  const pendingCollisions = new Map<string, PendingLoad<ResidencyChunkCollision>>();
  const collisionSignals = new Map<string, AbortSignal>();
  const collisionsByCellId = new Map<string, ResidencyChunkCollision>();
  const loadCalls: string[] = [], collisionLoadCalls: string[] = [];
  let focus: WorldPosition | null = initialFocus;
  const residency: NativeTileChunkResidency<LoadedResidencyChunk> = createNativeTileChunkResidency({
    scene, collisionWorld: world, settings, chunks, initialFocus,
    focusPosition: () => focus,
    loadChunkCollision: (chunk, signal) => {
      events.push(`loadCollision:${chunk.cellId}`); collisionLoadCalls.push(chunk.cellId); collisionSignals.set(chunk.cellId, signal);
      const collision = chunkCollision(chunk.cellId);
      collisionsByCellId.set(chunk.cellId, collision);
      if (!harnessOptions.collisionsWait) return Promise.resolve(collision);
      return new Promise<ResidencyChunkCollision>((resolve, reject) => { pendingCollisions.set(chunk.cellId, { signal, resolve, reject }); });
    },
    loadChunk: (chunk, signal) => new Promise<LoadedResidencyChunk>((resolve, reject) => {
      events.push(`load:${chunk.cellId}`); loadCalls.push(chunk.cellId);
      pending.set(chunk.cellId, { signal, resolve, reject });
    }),
  });
  releases.push(() => { residency.dispose(); scene.dispose(); engine.dispose(); });
  const builtChunks = new Map<string, LoadedResidencyChunk>();
  const resolveLoad = async (cellId: string) => {
    const load = pending.get(cellId);
    if (load === undefined) throw new Error(`no pending load for ${cellId}`);
    pending.delete(cellId);
    const container = new AssetContainer(scene);
    const terrain = CreateGround(`terrain ${cellId}`, { width: chunkEdgeMetres, height: chunkEdgeMetres }, scene);
    const visual = CreateBox(`visual ${cellId}`, { size: 1 }, scene);
    container.meshes.push(terrain, visual);
    container.removeAllFromScene();
    const originalDispose = container.dispose.bind(container);
    container.dispose = () => { events.push(`dispose:${cellId}`); originalDispose(); };
    const loaded: LoadedResidencyChunk = { container, terrainMeshes: [terrain], visualMeshes: [visual] };
    builtChunks.set(cellId, loaded);
    load.resolve(loaded);
    await flush();
    return loaded;
  };
  const resolveCollision = async (cellId: string) => {
    const load = pendingCollisions.get(cellId);
    if (load === undefined) throw new Error(`no pending collision load for ${cellId}`);
    pendingCollisions.delete(cellId);
    load.resolve(collisionsByCellId.get(cellId)!);
    await flush();
  };
  const rejectLoad = async <Result>(loads: Map<string, PendingLoad<Result>>, cellId: string, reason: string) => {
    loads.get(cellId)!.reject(new Error(reason));
    loads.delete(cellId);
    await flush();
  };
  const resolveAll = async () => { while (pending.size > 0) await resolveLoad([...pending.keys()][0]!); };
  const renderFrame = () => { scene.onBeforeRenderObservable.notifyObservers(scene); };
  await flush();
  return { scene, world, events, argumentsSeen, pending, pendingCollisions, collisionSignals, collisionsByCellId, loadCalls, collisionLoadCalls, residency,
    resolveLoad, resolveCollision, rejectLoad, resolveAll, builtChunks, renderFrame,
    setFocus: (x: number, z: number) => { focus = { x, y: 0, z }; },
    setFocusX: (x: number) => { focus = { x, y: 0, z: chunkEdgeMetres / 2 }; } };
}

describe("native tile chunk residency collision inputs", () => {
  it("refuses settings whose collision ring is not wider than the visual ring", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    expect(() => createNativeTileChunkResidency({ scene, collisionWorld: createCollisionWorld(), settings: { ...settings, collisionRadiusMetres: 10 },
      chunks: [], initialFocus: { x: 0, y: 0, z: 0 }, focusPosition: () => null, loadChunkCollision: () => Promise.reject(new Error("unused")),
      loadChunk: () => Promise.reject(new Error("unused")) })).toThrow(WorldResidencyError);
  });

  it("requires every chunk of the collision ring in source units before its collision load starts, loads every ring collision at once and at most three visual loads", async () => {
    const { events, argumentsSeen, loadCalls, collisionLoadCalls, resolveLoad } = await residencyHarness([0, 1, 2, 3, 4, 5], 25);
    expect(collisionLoadCalls).toEqual(["90_90/chunk-2-0", "90_90/chunk-1-0", "90_90/chunk-3-0", "90_90/chunk-0-0", "90_90/chunk-4-0"]);
    for (const cellId of collisionLoadCalls) expect(events.indexOf(`requireCell:${cellId}`)).toBeLessThan(events.indexOf(`loadCollision:${cellId}`));
    for (const cellId of loadCalls) expect(events.indexOf(`addCell:${cellId}`)).toBeLessThan(events.indexOf(`load:${cellId}`));
    expect(events).not.toContain("requireCell:90_90/chunk-5-0");
    expect(argumentsSeen[0]).toEqual({ minimumX: 0, minimumY: 0, maximumX: 1000, maximumY: 1000 });
    expect(loadCalls).toEqual(["90_90/chunk-2-0", "90_90/chunk-1-0", "90_90/chunk-3-0"]);
    await resolveLoad("90_90/chunk-2-0");
    expect(loadCalls).toHaveLength(4);
    expect(loadCalls[3]).toBe("90_90/chunk-0-0");
  });

  it("makes the collision of every ring chunk resident while all its visual loads are still pending", async () => {
    const { world, residency, pending } = await residencyHarness([0, 1, 2, 3, 4, 5], 25);
    expect(pending.size).toBe(3);
    expect(world.inspection()).toMatchObject({ requiredCellCount: 5, residentCellCount: 5, missingCellIds: [] });
    expect(world.collisionReadiness({ x: 4500, y: 500 })).toBe("ready");
    expect(residency.inspection()).toMatchObject({ loadedChunkCount: 0, loadingChunkCount: 3, collisionResidentChunkCount: 5, collisionLoadingChunkCount: 0 });
  });

  it("starts the visual load of a chunk only once its collision is resident", async () => {
    const { loadCalls, resolveCollision, world } = await residencyHarness([0, 1, 2], 5, { collisionsWait: true });
    expect(loadCalls).toEqual([]);
    expect(world.inspection().missingCellIds).toEqual(["90_90/chunk-0-0", "90_90/chunk-1-0", "90_90/chunk-2-0"]);
    await resolveCollision("90_90/chunk-1-0");
    expect(loadCalls).toEqual(["90_90/chunk-1-0"]);
    expect(world.inspection().missingCellIds).toEqual(["90_90/chunk-0-0", "90_90/chunk-2-0"]);
  });

  it("plans only the chunks it is given and disposes, aborts and releases every chunk of a tile that leaves the admitted set", async () => {
    const { world, events, pending, residency, resolveLoad, collisionsByCellId } = await residencyHarness([0, 1, 2], 5);
    await resolveLoad("90_90/chunk-0-0");
    const loadingSignal = pending.get("90_90/chunk-1-0")!.signal;
    residency.setChunks([residencyChunk(2)]);
    expect(events).toContain("dispose:90_90/chunk-0-0");
    expect(loadingSignal.aborted).toBe(true);
    expect(world.residentCells()).not.toContain(collisionsByCellId.get("90_90/chunk-0-0")!.collisionCell);
    expect(world.inspection().missingCellIds).toEqual([]);
    expect(world.residentCells().map(cell => cell.cellId)).toEqual(["90_90/chunk-2-0"]);
    expect(residency.inspection().knownChunkCount).toBe(1);
  });

  it("adds the decoded collision cell and its tile tree only, never a mesh, and culls only visual meshes with one null level", async () => {
    const { world, argumentsSeen, resolveLoad, scene, collisionsByCellId } = await residencyHarness([0, 1, 2], 5);
    const nearest = await resolveLoad("90_90/chunk-0-0");
    const farthest = await resolveLoad("90_90/chunk-2-0");
    const nearestCollision = collisionsByCellId.get("90_90/chunk-0-0")!;
    expect(world.residentCells()).toContain(nearestCollision.collisionCell);
    expect(argumentsSeen).toContain(nearestCollision.collisionCell);
    expect(argumentsSeen).toContain(nearestCollision.collisionTile);
    expect(argumentsSeen.some(argument => argument instanceof AbstractMesh)).toBe(false);
    expect(world.collisionTile(tileId)).toBe(nearestCollision.collisionTile);
    for (const loaded of [nearest, farthest]) {
      const [visual] = loaded.visualMeshes, [terrain] = loaded.terrainMeshes;
      expect(visual!.getLODLevels().map(level => ({ distance: level.distanceOrScreenCoverage, mesh: level.mesh }))).toEqual([{ distance: 10, mesh: null }]);
      expect((terrain as typeof visual)!.getLODLevels()).toEqual([]);
    }
    expect(scene.meshes).toContain(nearest.visualMeshes[0]);
    expect(scene.meshes).not.toContain(farthest.visualMeshes[0]);
  });

  it("resolves ready once every chunk of the initial collision ring is loaded", async () => {
    const { residency, resolveLoad, world } = await residencyHarness([0, 1, 2, 3], 5);
    let ready = false;
    void residency.ready().then(() => { ready = true; });
    await resolveLoad("90_90/chunk-0-0");
    await resolveLoad("90_90/chunk-1-0");
    expect(ready).toBe(false);
    await resolveLoad("90_90/chunk-2-0");
    expect(ready).toBe(true);
    expect(world.inspection().missingCellIds).toEqual([]);
  });

  it("aborts collision and visual loads whose chunk leaves the collision ring, never adds them and disposes the late result", async () => {
    const { events, pending, renderFrame, resolveLoad, setFocusX, builtChunks } = await residencyHarness([0, 1, 2], 5);
    const leaving = pending.get("90_90/chunk-2-0")!;
    setFocusX(-100);
    renderFrame();
    expect(leaving.signal.aborted).toBe(true);
    expect(events).toContain("removeCell:90_90/chunk-2-0");
    await resolveLoad("90_90/chunk-2-0");
    expect(events).toContain("dispose:90_90/chunk-2-0");
    expect(builtChunks.get("90_90/chunk-2-0")!.visualMeshes[0]!.isDisposed()).toBe(true);
    const waiting = await residencyHarness([0, 1, 2], 5, { collisionsWait: true });
    const leavingCollision = waiting.collisionSignals.get("90_90/chunk-2-0")!;
    waiting.setFocusX(-100);
    waiting.renderFrame();
    expect(leavingCollision.aborted).toBe(true);
    await waiting.resolveCollision("90_90/chunk-2-0");
    expect(waiting.events).not.toContain("addCell:90_90/chunk-2-0");
  });

  it("removes a chunk from the collision world before disposing it once it leaves the retain ring", async () => {
    const { events, residency, renderFrame, resolveAll, setFocusX, world } = await residencyHarness([0, 1, 2, 3, 4, 5], 5);
    await resolveAll();
    setFocusX(55);
    renderFrame();
    await flush();
    await resolveAll();
    const removed = events.indexOf("removeCell:90_90/chunk-0-0"), disposed = events.indexOf("dispose:90_90/chunk-0-0");
    expect(removed).toBeGreaterThanOrEqual(0);
    expect(removed).toBeLessThan(disposed);
    expect(world.residentCells().map(cell => cell.cellId)).not.toContain("90_90/chunk-0-0");
    const inspection = residency.inspection();
    expect(inspection.disposedChunkCount).toBeGreaterThan(0);
    expect(inspection.loadedChunkCount + inspection.loadingChunkCount).toBeLessThanOrEqual(inspection.retainedChunkCount);
  });

  it("keeps a chunk whose collision failed required, lists its reason, never loads its visuals and never retries it", async () => {
    const { pendingCollisions, residency, renderFrame, collisionLoadCalls, loadCalls, world, rejectLoad, resolveCollision } =
      await residencyHarness([0, 1], 5, { collisionsWait: true });
    await rejectLoad(pendingCollisions, "90_90/chunk-1-0", "collision resource absent");
    await resolveCollision("90_90/chunk-0-0");
    renderFrame();
    expect(residency.inspection().failedChunks).toEqual([{ cellId: "90_90/chunk-1-0", reason: "collision resource absent" }]);
    expect(world.inspection().missingCellIds).toEqual(["90_90/chunk-1-0"]);
    expect(collisionLoadCalls.filter(cellId => cellId === "90_90/chunk-1-0")).toHaveLength(1);
    expect(loadCalls).toEqual(["90_90/chunk-0-0"]);
  });

  it("keeps the collision of a chunk whose visual load failed resident and lists the visual reason", async () => {
    const { pending, residency, world, rejectLoad, loadCalls } = await residencyHarness([0, 1], 5);
    await rejectLoad(pending, "90_90/chunk-1-0", "model archive absent");
    expect(residency.inspection().failedChunks).toEqual([{ cellId: "90_90/chunk-1-0", reason: "model archive absent" }]);
    expect(world.inspection().missingCellIds).toEqual([]);
    expect(world.collisionReadiness({ x: 1500, y: 500 })).toBe("ready");
    expect(loadCalls.filter(cellId => cellId === "90_90/chunk-1-0")).toHaveLength(1);
  });

  it("makes no collision world call when rendered twice with the same focus and reports presentation settings", async () => {
    const { events, residency, renderFrame, resolveAll } = await residencyHarness([0, 1, 2], 5);
    await resolveAll();
    renderFrame();
    const callsBefore = events.length;
    renderFrame();
    renderFrame();
    expect(events.length).toBe(callsBefore);
    expect(residency.inspection()).toMatchObject({
      settings: { ...settings, status: "presentation", source: "derived from the converted chunk edge" },
      levelOfDetail: { policy: "null-level-culling", derivatives: "lod-derivative-unplanned" },
      knownChunkCount: 3, visibleChunkCount: 2, requiredChunkCount: 3, retainedChunkCount: 3, loadedChunkCount: 3, loadingChunkCount: 0,
      collisionResidentChunkCount: 3, collisionLoadingChunkCount: 0, failedChunks: [],
      retainedCellIds: ["90_90/chunk-0-0", "90_90/chunk-1-0", "90_90/chunk-2-0"],
      loadedCellIds: ["90_90/chunk-0-0", "90_90/chunk-1-0", "90_90/chunk-2-0"],
    });
  });

  it("shows a diagonal chunk once the focus walks within the visual ring inside the same chunk, without an explicit update", async () => {
    const chunks = [residencyChunk(0, 0), residencyChunk(1, 0), residencyChunk(0, 1), residencyChunk(1, 1)];
    const { residency, renderFrame, resolveAll, setFocus, scene, builtChunks } = await residencyHarnessForChunks(chunks, { x: chunkEdgeMetres / 2, y: 0, z: 0 });
    await resolveAll();
    renderFrame();
    const diagonalVisual = builtChunks.get("90_90/chunk-1-1")!.visualMeshes[0]!;
    expect(scene.meshes).not.toContain(diagonalVisual);
    setFocus(chunkEdgeMetres / 2, chunkEdgeMetres - 0.1);
    renderFrame();
    expect(scene.meshes).toContain(diagonalVisual);
    expect(residency.inspection().visibleChunkCount).toBe(4);
  });

  it("announces each settled load and each disposal before its container goes, to a listener added after ready, and never a failed chunk", async () => {
    const { residency, events, pending, renderFrame, resolveAll, setFocusX, rejectLoad } = await residencyHarness([0, 1, 2, 3, 4, 5], 5);
    const startupEvents: string[] = [];
    const stopStartupEvents = residency.subscribeChunkEvents({
      chunkLoaded: resident => { startupEvents.push(`chunkLoaded:${resident.chunk.cellId}`); },
      chunkDisposed: resident => { startupEvents.push(`chunkDisposed:${resident.chunk.cellId}`); },
    });
    await resolveAll();
    await residency.ready();
    expect(startupEvents).toEqual(["chunkLoaded:90_90/chunk-0-0", "chunkLoaded:90_90/chunk-1-0", "chunkLoaded:90_90/chunk-2-0"]);
    stopStartupEvents();
    const announcedLoads = new Map<string, unknown>();
    residency.subscribeChunkEvents({
      chunkLoaded: resident => { events.push(`chunkLoaded:${resident.chunk.cellId}`); announcedLoads.set(resident.chunk.cellId, resident.loaded); },
      chunkDisposed: resident => { events.push(`chunkDisposed:${resident.chunk.cellId}`); expect(resident.loaded.terrainMeshes[0]!.isDisposed()).toBe(false); },
    });
    const eventsBeforeWalk = events.length;
    setFocusX(55);
    renderFrame();
    await flush();
    await rejectLoad(pending, "90_90/chunk-3-0", "chunk payload refused");
    await resolveAll();
    const walkEvents = events.slice(eventsBeforeWalk).filter(event => event.startsWith("chunk"));
    expect(walkEvents).toEqual(["chunkDisposed:90_90/chunk-0-0", "chunkDisposed:90_90/chunk-1-0", "chunkLoaded:90_90/chunk-5-0", "chunkLoaded:90_90/chunk-4-0"]);
    expect(events.indexOf("chunkDisposed:90_90/chunk-0-0")).toBeLessThan(events.indexOf("dispose:90_90/chunk-0-0"));
    expect(startupEvents).toHaveLength(3);
    expect(residency.residentChunks().find(resident => resident.chunk.cellId === "90_90/chunk-4-0")!.loaded).toBe(announcedLoads.get("90_90/chunk-4-0"));
  });

  it("removes every cell, aborts every collision and visual load and disposes every container on dispose", async () => {
    const { residency, resolveLoad, pending, world, events } = await residencyHarness([0, 1, 2], 5);
    await resolveLoad("90_90/chunk-0-0");
    const stillLoading = pending.get("90_90/chunk-1-0")!;
    residency.dispose();
    expect(stillLoading.signal.aborted).toBe(true);
    expect(world.inspection()).toMatchObject({ requiredCellCount: 0, residentCellCount: 0 });
    expect(events).toContain("dispose:90_90/chunk-0-0");
    const waiting = await residencyHarness([0, 1], 5, { collisionsWait: true });
    const waitingSignal = waiting.collisionSignals.get("90_90/chunk-0-0")!;
    waiting.residency.dispose();
    expect(waitingSignal.aborted).toBe(true);
    expect(waiting.world.inspection()).toMatchObject({ requiredCellCount: 0, residentCellCount: 0 });
  });
});
