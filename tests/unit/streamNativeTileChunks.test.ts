import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { nativeFlameModelId, nativeFlameSourceMesh } from "../../src/scene/world/nativeFlameGraphContract";
import { streamNativeTileChunks } from "../../src/scene/world/streamNativeTileChunks";
import { attachNativeTileSystems, type AttachedNativeTileSystems, type NativeTileChunkSystemContents } from "../../src/scene/world/attachNativeTileSystems";
import { createTileModelTemplates, type LoadedTileResidencyChunk, type TileModelTemplates } from "../../src/scene/world/loadResidencyChunk";
import {
  createNativeTileChunkResidency, type NativeTileChunkResidency, type NativeTileChunkResidencyOptions, type ResidencyChunk, type ResidencyChunkEventListener,
  type ResidentChunk,
} from "../../src/scene/world/nativeTileChunkResidency";
import { readResidencyTile, type ResidencyTile } from "../../src/scene/world/nativeTileResidencyTiles";
import { committedMovementRules } from "../../src/runtime/committedMovementRules";
import type { CollisionCellContext } from "../../src/scene/world/movement/collisionCellContext";
import type { CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import type { NativeTileBspChunk, NativeTileSectionView } from "../../src/scene/world/loadNativeTileChunks";
import { residencyDrawLimitRules } from "../../src/scene/world/worldResidencyRing";
import { sourcePositionToWorld, type WorldPosition } from "../../src/world/sourceFrame";
import { fixtureTileId } from "../support/nativeTileFixtureStore";
import { servedStairPlacementIds, serveStairTileStore } from "../support/servedStairTileStore";
import { groundContactOnMesh } from "../support/groundContactOnMesh";
import { inspectNativeGroundContact } from "../../src/scene/world/nativeGroundContact";

vi.mock("../../src/scene/world/nativeTileResidencyTiles", () => ({ readResidencyTile: vi.fn() }));
vi.mock("../../src/scene/world/nativeTileChunkResidency", () => ({ createNativeTileChunkResidency: vi.fn() }));
vi.mock("../../src/scene/world/loadResidencyChunk", () => ({
  createTileModelTemplates: vi.fn(), loadResidencyChunk: vi.fn(async () => ({})), loadResidencyChunkCollision: vi.fn(async () => ({})),
}));
vi.mock("../../src/scene/world/attachNativeTileSystems", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/attachNativeTileSystems")>(),
  attachNativeTileSystems: vi.fn(),
}));
vi.mock("../../src/scene/world/nativeTileSectionInspection", () => ({ inspectNativeTileSection: vi.fn(() => ({})) }));
vi.mock("../../src/scene/world/nativeTileChunkContents", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/nativeTileChunkContents")>(),
  authoredAnchorPosition: vi.fn(() => new Vector3(0, 2, 0)),
  anchorOnChunkFloor: vi.fn(() => ({ chunk: { tileId: "20_20", chunkId: "chunk-0-0", terrain: { terrain: { sha256: "a".repeat(64) }, bytes: 64 } },
    floor: { position: new Vector3(0, 0, 0), primitiveKind: "terrain" } })),
  collisionFloorBelow: vi.fn(() => null),
  tileSpawnAnchor: vi.fn(() => ({ playerStart: "Fixture.PlayerStart0" })),
  describeTerrainChunks: vi.fn(() => []),
}));

const selectedTileId = "20_20", readableNeighbourTileId = "21_20", unreadableNeighbourTileId = "20_21";
const chunkEdgeSourceUnits = 4096;
const terrainLocations: Readonly<Record<string, readonly [number, number]>> = { "20_20": [16384, 81920], "21_20": [49152, 81920], "20_21": [16384, 114688] };
const tileCentreAnchor = [16384, 81920, 0] as const, eastEdgeAnchor = [32704, 81920, 0] as const, northEdgeAnchor = [16384, 98000, 0] as const;

function residencyChunk(tileId: string, chunkId: string): ResidencyChunk {
  return { tileId, chunkId, cellId: `${tileId}:${chunkId}`, footprint: { minimumX: 0, minimumZ: 0, maximumX: 1, maximumZ: 1 }, ownership: null };
}

function residencyTile(tileId: string, chunkIds: readonly string[], anchorLocation: readonly number[]): ResidencyTile {
  const [locationX, locationY] = terrainLocations[tileId]!;
  const tile = { tileId, manifest: { tileId, anchor: { location: anchorLocation, playerStart: "Fixture.PlayerStart0" }, gaps: [], resources: [], chunks: [] },
    manifestSha256: "b".repeat(64), chunks: chunkIds.map(chunkId => ({ chunkId, models: [], bsp: null })), grid: { chunkEdgeSourceUnits, locationX, locationY },
    terrainPlacement: { location: [locationX, locationY, 0], terrainScale: [128, 128, 76], heightmapWidth: 256, heightmapHeight: 256 },
    residencyChunks: chunkIds.map(chunkId => residencyChunk(tileId, chunkId)), ownershipGap: null };
  return tile as unknown as ResidencyTile;
}

const worldAtSource = (x: number, y: number): WorldPosition => sourcePositionToWorld({ x, y, z: 0 });

interface RecordedTileSystems {
  readonly tileId: string;
  readonly added: string[];
  readonly removed: string[];
  readonly bound: Set<string>;
  readonly cullingSettings: boolean[];
  readonly dispose: Mock<() => void>;
}

describe("streamed native tile chunks", () => {
  let engine: NullEngine, scene: Scene;
  let residencyOptions: NativeTileChunkResidencyOptions<LoadedTileResidencyChunk> | null;
  let resident: ResidentChunk<LoadedTileResidencyChunk>[], chunkListeners: Set<ResidencyChunkEventListener<LoadedTileResidencyChunk>>;
  let residencyDispose: Mock<() => void>, setChunkCalls: ResidencyChunk[][], anchorLocation: readonly number[];
  let templateDisposals: Map<string, Mock<() => void>>, recordedSystems: RecordedTileSystems[], tilesWhoseSystemsFail: Set<string>;
  let focus: WorldPosition | null, setLevelScope: Mock<CollisionWorld["setLevelScope"]>, context: CollisionCellContext;

  function loadedChunk(chunk: ResidencyChunk): LoadedTileResidencyChunk {
    const terrainMesh = MeshBuilder.CreateBox(`terrain ${chunk.cellId}`, { size: 1 }, scene);
    const bspChunk: NativeTileBspChunk = { chunkId: chunk.chunkId, resource: `/l2/bsp/${chunk.cellId}`, sections: [], nodeRanges: [], meshes: [] };
    const loaded = { terrainMeshes: [terrainMesh], terrain: { meshes: [terrainMesh] }, bspChunk, instances: [] };
    return loaded as unknown as LoadedTileResidencyChunk;
  }

  function becomeResident(chunk: ResidencyChunk) {
    const entry = { chunk, loaded: loadedChunk(chunk) };
    resident.push(entry);
    for (const listener of [...chunkListeners]) listener.chunkLoaded(entry);
  }

  function leaveResidency(cellId: string) {
    const entry = resident.find(candidate => candidate.chunk.cellId === cellId)!;
    resident = resident.filter(candidate => candidate !== entry);
    for (const listener of [...chunkListeners]) listener.chunkDisposed(entry);
  }

  const systemsOf = (tileId: string) => recordedSystems.filter(systems => systems.tileId === tileId);

  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine); scene.useRightHandedSystem = true;
    residencyOptions = null; resident = []; chunkListeners = new Set(); setChunkCalls = []; residencyDispose = vi.fn<() => void>(); templateDisposals = new Map();
    recordedSystems = []; tilesWhoseSystemsFail = new Set(); anchorLocation = eastEdgeAnchor; focus = null;
    setLevelScope = vi.fn<CollisionWorld["setLevelScope"]>();
    context = { world: { setLevelScope } as unknown as CollisionWorld, rules: committedMovementRules, focusPosition: () => focus };
    vi.mocked(readResidencyTile).mockImplementation(async tileId => {
      if (tileId === unreadableNeighbourTileId) throw new Error(`Native tile ${tileId} pins no native-tile-collision resource.`);
      if (tileId === selectedTileId) return residencyTile(tileId, ["chunk-0-0", "chunk-3-0"], anchorLocation);
      if (tileId === readableNeighbourTileId) return residencyTile(tileId, ["chunk-0-0"], anchorLocation);
      return null;
    });
    vi.mocked(createNativeTileChunkResidency).mockImplementation(options => {
      residencyOptions = options as unknown as NativeTileChunkResidencyOptions<LoadedTileResidencyChunk>;
      const residency: NativeTileChunkResidency<LoadedTileResidencyChunk> = {
        ready: async () => {},
        subscribeChunkEvents: listener => { chunkListeners.add(listener); return () => { chunkListeners.delete(listener); }; },
        setChunks: chunks => { setChunkCalls.push([...chunks]); },
        residentChunks: () => [...resident],
        inspection: () => ({ loadedChunkCount: resident.length }) as unknown as ReturnType<NativeTileChunkResidency<LoadedTileResidencyChunk>["inspection"]>,
        dispose: residencyDispose,
      };
      return residency as unknown as ReturnType<typeof createNativeTileChunkResidency>;
    });
    vi.mocked(createTileModelTemplates).mockImplementation(() => {
      const dispose = vi.fn<() => void>();
      const templates: TileModelTemplates = { template: async () => { throw new Error("no templates in this test"); }, loadedCount: 0, dispose };
      templateDisposals.set(`templates ${templateDisposals.size}`, dispose);
      return templates;
    });
    vi.mocked(attachNativeTileSystems).mockImplementation(async (_scene, manifest, { initialChunks }) => {
      if (tilesWhoseSystemsFail.has(manifest.tileId)) throw new Error(`Native tile ${manifest.tileId} lighting payload refused.`);
      const recorded: RecordedTileSystems = { tileId: manifest.tileId, added: [], removed: [], bound: new Set(initialChunks.map(chunk => chunk.chunkId)),
        cullingSettings: [], dispose: vi.fn<() => void>() };
      recordedSystems.push(recorded);
      const binding = { frame: () => null, setCulling: (enabled: boolean) => { recorded.cullingSettings.push(enabled); } };
      return {
        visibility: { binding, inspection: () => ({ gap: null, culling: recorded.cullingSettings.at(-1) ?? false, targetChunkIds: [...recorded.bound].sort(), unmappedChunks: [] }) },
        lighting: { materialUniforms: null, inspection: () => ({ gap: null, sectionCount: recorded.bound.size,
          sections: [...recorded.bound].map(chunkId => ({ chunkId, lighting: "lightmapped" })) }) },
        movers: null, moverGap: null, mapEmitterPlacements: { gap: null, inspection: () => [] },
        addChunk: async (contents: NativeTileChunkSystemContents) => { recorded.added.push(contents.chunkId); recorded.bound.add(contents.chunkId); },
        removeChunk: (chunkId: string) => { recorded.removed.push(chunkId); recorded.bound.delete(chunkId); },
        releaseDeferredFlameMaterials: vi.fn(async () => {}),
        boundChunkIds: () => [...recorded.bound].sort(),
        dispose: recorded.dispose,
      } as unknown as AttachedNativeTileSystems;
    });
  });

  afterEach(() => { scene.dispose(); engine.dispose(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

  async function streamWithStartupChunks(startupChunks: readonly ResidencyChunk[], streamedTileId = selectedTileId) {
    const residencyFactory = vi.mocked(createNativeTileChunkResidency).getMockImplementation()!;
    vi.mocked(createNativeTileChunkResidency).mockImplementationOnce(options => {
      const residency = residencyFactory(options);
      queueMicrotask(() => { for (const chunk of startupChunks) becomeResident(chunk); });
      return residency;
    });
    return (await streamNativeTileChunks(scene, new AbortController().signal, streamedTileId, context))!;
  }

  it("attaches the selected tile's systems as the view fog tile with its startup chunks and a startup neighbour chunk to its own resident tile's systems", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0"), residencyChunk(readableNeighbourTileId, "chunk-0-0")]);
    await vi.waitFor(() => expect(systemsOf(readableNeighbourTileId)[0]?.added).toEqual(["chunk-0-0"]));
    const selectedCall = vi.mocked(attachNativeTileSystems).mock.calls.find(([, manifest]) => manifest.tileId === selectedTileId)!;
    expect(selectedCall[2].initialChunks.map(contents => contents.chunkId)).toEqual(["chunk-0-0"]);
    expect([...systemsOf(selectedTileId)[0]!.bound]).toEqual(["chunk-0-0"]);
    expect(residencyOptions!.chunks.map(chunk => chunk.cellId)).toEqual([
      `${selectedTileId}:chunk-0-0`, `${selectedTileId}:chunk-3-0`, `${readableNeighbourTileId}:chunk-0-0`]);
    const neighbourCall = vi.mocked(attachNativeTileSystems).mock.calls.find(([, manifest]) => manifest.tileId === readableNeighbourTileId)!;
    for (const call of [selectedCall, neighbourCall]) expect(call[2].drawLimitRules).toEqual(residencyDrawLimitRules(residencyOptions!.settings));
    expect([selectedCall[2].viewFogRole, neighbourCall[2].viewFogRole]).toEqual(["view-tile", "resident-tile"]);
    expect(section).not.toHaveProperty("setTerrainPreview");
    section.dispose();
  });

  it("binds a selected-tile chunk that loads after startup, unbinds it when it is disposed and binds it again when it reloads", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    const [selectedSystems] = systemsOf(selectedTileId);
    becomeResident(residencyChunk(selectedTileId, "chunk-3-0"));
    await Promise.resolve();
    expect(selectedSystems!.added).toEqual(["chunk-3-0"]);
    expect(section.inspection().streamedTiles!.find(tile => tile.tileId === selectedTileId)!.systems).toMatchObject({ attached: true,
      residentChunkIds: ["chunk-0-0", "chunk-3-0"], boundChunkIds: ["chunk-0-0", "chunk-3-0"], chunkFailures: [],
      visibility: { gap: null, targetChunkIds: ["chunk-0-0", "chunk-3-0"] }, lighting: { gap: null, lightmappedChunkIds: ["chunk-0-0", "chunk-3-0"] } });
    leaveResidency(`${selectedTileId}:chunk-3-0`);
    expect(selectedSystems!.removed).toEqual(["chunk-3-0"]);
    expect([...selectedSystems!.bound]).toEqual(["chunk-0-0"]);
    becomeResident(residencyChunk(selectedTileId, "chunk-3-0"));
    await Promise.resolve();
    expect(selectedSystems!.added).toEqual(["chunk-3-0", "chunk-3-0"]);
    expect([...selectedSystems!.bound].sort()).toEqual(["chunk-0-0", "chunk-3-0"]);
    section.dispose();
  });

  it("gives a neighbour tile its own systems on its first resident chunk and releases them on its last disposed chunk", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    expect(systemsOf(readableNeighbourTileId)).toEqual([]);
    becomeResident(residencyChunk(readableNeighbourTileId, "chunk-0-0"));
    await vi.waitFor(() => expect(systemsOf(readableNeighbourTileId)[0]?.added).toEqual(["chunk-0-0"]));
    const neighbourCall = vi.mocked(attachNativeTileSystems).mock.calls.find(([, manifest]) => manifest.tileId === readableNeighbourTileId)!;
    expect(neighbourCall[2].initialChunks).toEqual([]);
    expect(section.inspection().streamedTiles!.find(tile => tile.tileId === readableNeighbourTileId)!.systems)
      .toMatchObject({ attached: true, boundChunkIds: ["chunk-0-0"], lighting: { lightmappedChunkIds: ["chunk-0-0"] } });
    leaveResidency(`${readableNeighbourTileId}:chunk-0-0`);
    expect(systemsOf(readableNeighbourTileId)[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(section.inspection().streamedTiles!.find(tile => tile.tileId === readableNeighbourTileId)!.systems).toBeNull();
    becomeResident(residencyChunk(readableNeighbourTileId, "chunk-0-0"));
    await vi.waitFor(() => expect(systemsOf(readableNeighbourTileId)).toHaveLength(2));
    section.dispose();
    expect(systemsOf(readableNeighbourTileId)[1]!.dispose).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected tile's systems after its last chunk leaves, since the section hands them to its callers", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    leaveResidency(`${selectedTileId}:chunk-0-0`);
    const [selectedSystems] = systemsOf(selectedTileId);
    expect(selectedSystems!.removed).toEqual(["chunk-0-0"]);
    expect(selectedSystems!.dispose).not.toHaveBeenCalled();
    expect(section.inspection().streamedTiles!.find(tile => tile.tileId === selectedTileId)!.systems).toMatchObject({ attached: true, boundChunkIds: [] });
    section.dispose();
  });

  it("switches culling on every streamed tile's visibility, including a tile attached after the switch", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    section.tileVisibility!.setCulling(true);
    becomeResident(residencyChunk(readableNeighbourTileId, "chunk-0-0"));
    await vi.waitFor(() => expect(systemsOf(readableNeighbourTileId)).toHaveLength(1));
    expect(systemsOf(selectedTileId)[0]!.cullingSettings).toEqual([false, true]);
    expect(systemsOf(readableNeighbourTileId)[0]!.cullingSettings).toEqual([true]);
    section.tileVisibility!.setCulling(false);
    expect(systemsOf(readableNeighbourTileId)[0]!.cullingSettings).toEqual([true, false]);
    section.dispose();
  });

  it("lists a neighbour tile whose systems cannot attach as a systems gap and keeps the section", async () => {
    tilesWhoseSystemsFail.add(readableNeighbourTileId);
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    becomeResident(residencyChunk(readableNeighbourTileId, "chunk-0-0"));
    const neighbourSystems = () => section.inspection().streamedTiles!.find(tile => tile.tileId === readableNeighbourTileId)!.systems;
    await vi.waitFor(() => expect(neighbourSystems()?.gap).toBe(`Native tile ${readableNeighbourTileId} lighting payload refused.`));
    expect(neighbourSystems()).toMatchObject({ attached: false, residentChunkIds: ["chunk-0-0"], boundChunkIds: [], visibility: null, lighting: null });
    section.dispose();
  });

  it("keeps the section and lists an unreadable requested tile as a streamed tile gap and a stalled level request", async () => {
    anchorLocation = northEdgeAnchor;
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    expect(section.inspection().streamedTiles!.map(({ tileId, chunkCount, gap }) => ({ tileId, chunkCount, gap }))).toEqual([
      { tileId: selectedTileId, chunkCount: 2, gap: null },
      { tileId: unreadableNeighbourTileId, chunkCount: 0, gap: `Native tile ${unreadableNeighbourTileId} pins no native-tile-collision resource.` },
    ]);
    expect(section.inspection().residency!.levelSet).toMatchObject({ mainTileId: selectedTileId, attachedTileIds: [], requestedTileIds: [unreadableNeighbourTileId],
      gaps: [`seamless-level-load-failure-unresolved:${unreadableNeighbourTileId}`] });
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ pendingTileIds: [], unavailableTileIds: [unreadableNeighbourTileId], detachedTileIds: [] }));
    expect(residencyOptions!.chunks.map(chunk => chunk.cellId)).toEqual([`${selectedTileId}:chunk-0-0`, `${selectedTileId}:chunk-3-0`]);
    section.dispose();
  });

  it("keeps an unreadable slide tile unavailable in the level scope after the level set clears its request, and reads it only once (SM-2 R9, q9)", async () => {
    anchorLocation = tileCentreAnchor;
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    const renderFrame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    focus = worldAtSource(16384, 90200);
    renderFrame();
    await vi.waitFor(() => expect(section.inspection().residency!.levelSet.gaps).toEqual([`seamless-level-load-failure-unresolved:${unreadableNeighbourTileId}`]));
    for (let frame = 0; frame < 3; frame += 1) renderFrame();
    expect(section.inspection().residency!.levelSet).toMatchObject({ anchor: { x: 16384, y: 81920 }, pending: null, requestedTileIds: [] });
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ pendingTileIds: [], unavailableTileIds: [unreadableNeighbourTileId] }));
    expect(vi.mocked(readResidencyTile).mock.calls.map(([tileId]) => tileId)).toEqual([selectedTileId, unreadableNeighbourTileId]);
    section.dispose();
  });

  it("lists a tile whose chunk ownership leaves the tile as a streamed tile gap and keeps the section", async () => {
    anchorLocation = tileCentreAnchor;
    const readTile = vi.mocked(readResidencyTile).getMockImplementation()!;
    vi.mocked(readResidencyTile).mockImplementation(async (tileId, signal) => {
      const tile = await readTile(tileId, signal);
      return tile === null || tileId !== selectedTileId ? tile : { ...tile, ownershipGap: `chunk-ownership-outside-tile:${tileId}` };
    });
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    expect(section.inspection().streamedTiles!.map(({ tileId, gap }) => ({ tileId, gap })))
      .toEqual([{ tileId: selectedTileId, gap: `chunk-ownership-outside-tile:${selectedTileId}` }]);
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ terrainOutsideTileIds: [selectedTileId],
      levelCells: [residencyChunk(selectedTileId, "chunk-0-0"), residencyChunk(selectedTileId, "chunk-3-0")] }));
    section.dispose();
  });

  it("follows the pawn: requests the east tile once past the anchor step, admits its chunks and scope, and drops them when the pawn leaves its purge distance", async () => {
    anchorLocation = tileCentreAnchor;
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    const renderFrame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(residencyOptions!.chunks.map(chunk => chunk.cellId)).toEqual([`${selectedTileId}:chunk-0-0`, `${selectedTileId}:chunk-3-0`]);
    focus = worldAtSource(24576, 81920);
    renderFrame();
    expect(vi.mocked(readResidencyTile).mock.calls.map(([tileId]) => tileId)).toEqual([selectedTileId]);
    focus = worldAtSource(24700, 81920);
    for (let frame = 0; frame < 3; frame += 1) renderFrame();
    await vi.waitFor(() => expect(setChunkCalls).toHaveLength(1));
    expect(setChunkCalls[0]!.map(chunk => chunk.cellId)).toEqual([`${selectedTileId}:chunk-0-0`, `${selectedTileId}:chunk-3-0`, `${readableNeighbourTileId}:chunk-0-0`]);
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ ownerTileId: selectedTileId, attachedTileIds: [readableNeighbourTileId], anchor: { x: 24576, y: 81920 } }));
    expect(vi.mocked(readResidencyTile).mock.calls.map(([tileId]) => tileId)).toEqual([selectedTileId, readableNeighbourTileId]);
    expect(section.inspection().residency).toMatchObject({ focusTileId: selectedTileId, levelSet: { anchor: { x: 24576, y: 81920 }, phase: { x: -1, y: 0 } } });
    focus = worldAtSource(14151, 81920);
    renderFrame();
    expect(setChunkCalls).toHaveLength(2);
    expect(setChunkCalls[1]!.map(chunk => chunk.cellId)).toEqual([`${selectedTileId}:chunk-0-0`, `${selectedTileId}:chunk-3-0`]);
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ ownerTileId: selectedTileId, attachedTileIds: [], anchor: { x: 16384, y: 81920 },
      pendingTileIds: [], detachedTileIds: [readableNeighbourTileId] }));
    section.dispose();
    expect(setLevelScope).toHaveBeenLastCalledWith(null);
  });

  it("publishes the level scope with the stepped anchor when an anchor step admits no new tile", async () => {
    anchorLocation = tileCentreAnchor;
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    const renderFrame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    focus = worldAtSource(24700, 81920);
    renderFrame();
    await vi.waitFor(() => expect(setChunkCalls).toHaveLength(1));
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ ownerTileId: selectedTileId, attachedTileIds: [readableNeighbourTileId], anchor: { x: 24576, y: 81920 } }));
    const scopeCallsBeforeStep = setLevelScope.mock.calls.length;
    focus = worldAtSource(32770, 81920);
    renderFrame();
    expect(setLevelScope.mock.calls.length).toBe(scopeCallsBeforeStep + 1);
    expect(setLevelScope).toHaveBeenLastCalledWith(expect.objectContaining({ ownerTileId: selectedTileId, attachedTileIds: [readableNeighbourTileId], anchor: { x: 32768, y: 81920 } }));
    expect(setChunkCalls).toHaveLength(1);
    expect(section.inspection().residency).toMatchObject({ levelSet: { anchor: { x: 32768, y: 81920 }, attachedTileIds: [readableNeighbourTileId] } });
    section.dispose();
  });

  it("releases the systems, the residency and the model templates of every tile on dispose and stops hearing chunk events", async () => {
    const section = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    const loadSignal = new AbortController().signal;
    await residencyOptions!.loadChunk(residencyChunk(selectedTileId, "chunk-3-0"), loadSignal);
    await residencyOptions!.loadChunk(residencyChunk(readableNeighbourTileId, "chunk-0-0"), loadSignal);
    expect(templateDisposals.size).toBe(2);
    section.dispose();
    section.dispose();
    for (const systems of recordedSystems) expect(systems.dispose).toHaveBeenCalledTimes(1);
    expect(residencyDispose).toHaveBeenCalledTimes(1);
    expect(chunkListeners.size).toBe(0);
    for (const dispose of templateDisposals.values()) expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("returns null and creates no residency when the selected tile is not in the catalog", async () => {
    vi.mocked(readResidencyTile).mockResolvedValue(null);
    expect(await streamNativeTileChunks(scene, new AbortController().signal, selectedTileId, context)).toBeNull();
    expect(createNativeTileChunkResidency).not.toHaveBeenCalled();
  });

  it("unions flame declaredPlacementIds across admitted tiles and caches a named gap instead of throwing on a two-archive neighbour", async () => {
    const flameModel = (archiveSha256: string, placementIds: readonly string[]) => ({
      id: nativeFlameModelId, archive: `/l2/${archiveSha256}/asset.l2asset`, archiveSha256,
      placements: placementIds.map(id => ({ id, modelId: nativeFlameModelId, sourceMesh: nativeFlameSourceMesh })),
    });
    const selectedWithFlames = residencyTile(selectedTileId, ["chunk-0-0", "chunk-3-0"], anchorLocation);
    Object.assign(selectedWithFlames.chunks[0]!, { models: [flameModel("a".repeat(64), ["interlude:20_20.StaticMeshActor10"])] });
    const neighbourWithFlames = residencyTile(readableNeighbourTileId, ["chunk-0-0"], anchorLocation);
    Object.assign(neighbourWithFlames.chunks[0]!, { models: [flameModel("a".repeat(64), ["interlude:21_20.StaticMeshActor20"])] });
    vi.mocked(readResidencyTile).mockImplementation(async tileId =>
      tileId === selectedTileId ? selectedWithFlames : tileId === readableNeighbourTileId ? neighbourWithFlames : null);
    const unionSection = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0"), residencyChunk(readableNeighbourTileId, "chunk-0-0")]);
    expect(unionSection.tileFlames!.declaredPlacementIds()).toEqual([
      "interlude:20_20.StaticMeshActor10", "interlude:21_20.StaticMeshActor20",
    ]);
    unionSection.dispose();

    const badNeighbour = residencyTile(readableNeighbourTileId, ["chunk-0-0", "chunk-1-0"], anchorLocation);
    Object.assign(badNeighbour.chunks[0]!, { models: [flameModel("a".repeat(64), ["interlude:21_20.StaticMeshActor21"])] });
    Object.assign(badNeighbour.chunks[1]!, { models: [flameModel("b".repeat(64), ["interlude:21_20.StaticMeshActor22"])] });
    vi.mocked(readResidencyTile).mockImplementation(async tileId =>
      tileId === selectedTileId ? selectedWithFlames : tileId === readableNeighbourTileId ? badNeighbour : null);
    const badSection = await streamWithStartupChunks([residencyChunk(selectedTileId, "chunk-0-0")]);
    expect(badSection.tileFlames!.declaredPlacementIds()).toEqual(["interlude:20_20.StaticMeshActor10"]);
    expect(badSection.tileFlames!.declaredPlacementIds()).toEqual(["interlude:20_20.StaticMeshActor10"]);
    expect(badSection.tileFlames!.tileSource(readableNeighbourTileId)).toEqual({ kind: "gap", reason: expect.stringContaining("two archives") });
    badSection.dispose();
  });

  it("joins a served stair export to its placement id through the real tile read on the streaming route, and nothing for another export or tile", async () => {
    const servedTileReads = await vi.importActual<typeof import("../../src/scene/world/nativeTileResidencyTiles")>("../../src/scene/world/nativeTileResidencyTiles");
    vi.mocked(readResidencyTile).mockImplementation(servedTileReads.readResidencyTile);
    serveStairTileStore(["flat-terrain-on-sector-rule", "absent", "absent"]);
    const section = await streamWithStartupChunks([residencyChunk(fixtureTileId, "chunk-0-0")], fixtureTileId);
    expect(section.staticPlacementIdOf!(fixtureTileId, 922)).toBe(`interlude:${fixtureTileId}.StaticMeshActor1910`);
    expect(section.staticPlacementIdOf!(fixtureTileId, 920)).toBe(`interlude:${fixtureTileId}.StaticMeshActor1908`);
    expect(section.staticPlacementIdOf!(fixtureTileId, 923)).toBeNull();
    expect(section.staticPlacementIdOf!(selectedTileId, 922)).toBeNull();
    expect((section.manifest as NativeTileSectionView).placements.map(placement => placement.id)).toEqual([...servedStairPlacementIds(3).values()]);
    section.dispose();
  });

  it("lists every read tile's chunk placements, models and BSP records in the streamed view, so a selected or neighbour tile hit resolves", async () => {
    const modelId = "interlude:Fixture_S.FixtureMesh", sha256 = "c".repeat(64), resource = `/l2/maps/${sha256}/native-tile-chunk-bsp/bsp.glb`;
    const tilesWithContents = [selectedTileId, readableNeighbourTileId].map(tileId => Object.assign(residencyTile(tileId, ["chunk-0-0"], anchorLocation), {
      chunks: [{ chunkId: "chunk-0-0", bsp: { resource, sha256 }, models: [{ id: modelId, archive: `/l2/${sha256}/asset.l2asset`, archiveSha256: sha256,
        placements: [{ id: `interlude:${tileId}.StaticMeshActor1`, modelId, sourceMesh: "Fixture_S.FixtureMesh", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }] }] }] }));
    vi.mocked(readResidencyTile).mockImplementation(async tileId => tilesWithContents.find(tile => tile.tileId === tileId) ?? null);
    const section = await streamWithStartupChunks(tilesWithContents.map(tile => residencyChunk(tile.tileId, "chunk-0-0")));
    const hitMeshes = tilesWithContents.flatMap(({ tileId, chunks: [chunk] }) => {
      const root = new TransformNode(`placement ${tileId}`, scene), placementMesh = MeshBuilder.CreateBox(`placement mesh ${tileId}`, { size: 1 }, scene);
      root.metadata = { nativePlacement: chunk!.models[0]!.placements[0] }; placementMesh.parent = root;
      const bspMesh = MeshBuilder.CreateBox(`bsp mesh ${tileId}`, { size: 1 }, scene);
      bspMesh.metadata = { nativeBsp: { id: `${tileId}/chunk-0-0`, tileId, chunkId: "chunk-0-0", resource, sha256 } };
      return [placementMesh, bspMesh];
    });
    expect(hitMeshes.map(mesh => inspectNativeGroundContact(scene, groundContactOnMesh(mesh), section).meshReferences[0]!.source)
      .map(source => [source!.kind, source!.status])).toEqual([["placement", "metadata-linked"], ["bsp", "metadata-linked"], ["placement", "metadata-linked"], ["bsp", "metadata-linked"]]);
    section.dispose();
  });
});
