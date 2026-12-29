import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { seamlessTileIdOf } from "../../shared/seamlessMapIndex";
import { sourceDistanceToWorld, writeWorldPositionAsSource, type MutableSourcePosition } from "../../world/sourceFrame";
import { nativeMeshBounds, type NativeSection, type NativeWorldSceneInspection } from "./nativeWorldGeometry";
import type { NativeTileSectionView } from "./loadNativeTileChunks";
import {
  createTileModelTemplates, loadResidencyChunk, loadResidencyChunkCollision, type LoadedTileResidencyChunk, type TileModelTemplates,
} from "./loadResidencyChunk";
import type { CollisionCellContext } from "./movement/collisionCellContext";
import type { CollisionLevelScope } from "./movement/core/collisionWorld";
import {
  anchorOnChunkFloor, authoredAnchorPosition, collisionFloorBelow, describeTerrainChunks, describeTileBspRecords, describeTileModels, describeTilePlacements,
  tileSpawnAnchor,
} from "./nativeTileChunkContents";
import {
  createNativeTileChunkResidency, type NativeTileChunkResidency, type NativeTileChunkResidencyInspection, type ResidentChunk,
} from "./nativeTileChunkResidency";
import { describeNativeTileGapRow } from "./nativeTileChunkManifest";
import { readResidencyTile, type ResidencyTile } from "./nativeTileResidencyTiles";
import {
  isNativeFlamePlacement, tileFlameDeclarations, type NativeTileFlameChunk, type NativeTileFlameSource,
} from "./nativeTileFlamePlan";
import { inspectNativeTileSection } from "./nativeTileSectionInspection";
import type { SeamlessHorizontalPosition } from "./seamlessLevelAnchor";
import { createSeamlessLevelSet, type SeamlessLevelSet, type SeamlessLevelSetInspection } from "./seamlessLevelSet";
import { tileFailureMessage } from "./attachNativeTileSystems";
import { createStreamedTileSystems, type StreamedTileSystems, type StreamedTileSystemsInspection } from "./streamedTileSystems";
import { residencyDrawLimitRules, worldResidencySettingsForChunkEdge } from "./worldResidencyRing";
import { staticPlacementIdOfTiles } from "./nativeTileStaticPlacements";

export interface StreamedTileInspection {
  readonly tileId: string;
  readonly chunkCount: number;
  readonly gap: string | null;
  readonly systems: StreamedTileSystemsInspection | null;
}

export interface StreamedResidencyInspection extends NativeTileChunkResidencyInspection {
  readonly focusTileId: string;
  readonly levelSet: SeamlessLevelSetInspection;
}

const disposedDuringLoading = () => new Error("Native tile was disposed during loading.");
const tileAbsentFromCatalogReason = "native-tile-absent-from-catalog";

function residentMeshes(resident: readonly ResidentChunk<LoadedTileResidencyChunk>[]) {
  return resident.flatMap(({ loaded }) => [...loaded.terrainMeshes, ...(loaded.bspChunk?.meshes ?? []), ...loaded.instances.flatMap(instance => instance.root.getChildMeshes())]);
}

const terrainLocationOf = (tile: ResidencyTile): SeamlessHorizontalPosition => ({ x: tile.grid.locationX, y: tile.grid.locationY });

export async function streamNativeTileChunks(scene: Scene, signal: AbortSignal, tileId: string, context: CollisionCellContext): Promise<NativeSection | null> {
  const lifetime = new AbortController();
  const tileReads = new Map<string, Promise<ResidencyTile | null>>(), tiles = new Map<string, ResidencyTile>(), tileGaps = new Map<string, string>();
  const templatesByTile = new Map<string, TileModelTemplates>(), readsInFlight = new Set<string>(), failedTileIds = new Set<string>();
  let residency: NativeTileChunkResidency<LoadedTileResidencyChunk> | null = null, stopChunkEvents: (() => void) | null = null;
  let tileSystems: StreamedTileSystems | null = null, levelObserver: Observer<Scene> | null = null, disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true; lifetime.abort(); signal.removeEventListener("abort", dispose);
    scene.onDisposeObservable.remove(observer);
    if (levelObserver !== null) scene.onBeforeRenderObservable.remove(levelObserver);
    stopChunkEvents?.();
    tileSystems?.dispose();
    residency?.dispose();
    context.world.setLevelScope(null);
    for (const templates of templatesByTile.values()) templates.dispose();
  };
  const observer = scene.onDisposeObservable.addOnce(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  const templatesFor = (tileIdOfChunk: string) => {
    let templates = templatesByTile.get(tileIdOfChunk);
    if (templates === undefined) { templates = createTileModelTemplates(scene, lifetime.signal); templatesByTile.set(tileIdOfChunk, templates); }
    return templates;
  };
  const readTileOnce = (residencyTileId: string) => {
    let read = tileReads.get(residencyTileId);
    if (read === undefined) {
      read = readResidencyTile(residencyTileId, lifetime.signal).then(tile => {
        if (tile !== null) tiles.set(residencyTileId, tile);
        if (tile?.ownershipGap) tileGaps.set(residencyTileId, tile.ownershipGap);
        return tile;
      });
      tileReads.set(residencyTileId, read);
    }
    return read;
  };
  try {
    const selected = await readTileOnce(tileId);
    if (selected === null) { dispose(); return null; }
    const [authoredX, authoredY] = selected.manifest.anchor.location;
    const levelSet: SeamlessLevelSet = createSeamlessLevelSet({ mainTileId: tileId, mainTerrainLocation: terrainLocationOf(selected) });
    const authoredSource: SeamlessHorizontalPosition = { x: authoredX, y: authoredY };
    const focusSourceScratch: MutableSourcePosition = { x: 0, y: 0, z: 0 };
    const focusSource = (): SeamlessHorizontalPosition => {
      const focus = context.focusPosition();
      return focus === null ? authoredSource : writeWorldPositionAsSource(focus, focusSourceScratch);
    };
    const admittedChunks = () => [...levelSet.admittedTileIds()].sort().flatMap(admittedTileId => tiles.get(admittedTileId)?.residencyChunks ?? []);
    const admittedReadKey = () => [...levelSet.admittedTileIds()].filter(admittedTileId => tiles.has(admittedTileId)).sort().join("|");
    const everAttachedTileIds = new Set<string>();
    const levelScope = (): CollisionLevelScope => {
      const admittedTileIds = [...levelSet.admittedTileIds()].sort(), requestedTileIds = levelSet.requestedTileIds();
      for (const attachedTileId of levelSet.attachedTileIds()) everAttachedTileIds.add(attachedTileId);
      const pendingTileIds = requestedTileIds.filter(requestedTileId => !failedTileIds.has(requestedTileId));
      const unavailableTileIds = [...failedTileIds].sort();
      const detachedTileIds = [...everAttachedTileIds].filter(attachedTileId => !admittedTileIds.includes(attachedTileId) && !requestedTileIds.includes(attachedTileId)).sort();
      return { ownerTileId: tileId, attachedTileIds: levelSet.attachedTileIds(), anchor: levelSet.anchor(), mainTerrain: selected.terrainPlacement,
        pendingTileIds, unavailableTileIds, detachedTileIds,
        terrainOutsideTileIds: admittedTileIds.filter(admittedTileId => (tiles.get(admittedTileId)?.ownershipGap ?? null) !== null),
        levelCells: admittedChunks() };
    };
    const levelScopeKey = () => `${levelSet.revision()}|${failedTileIds.size}`;
    let publishedScopeKey: string | null = null, publishedAdmittedKey: string | null = null;
    const publishLevelScope = () => {
      publishedScopeKey = levelScopeKey();
      context.world.setLevelScope(levelScope());
    };
    const publishLevelSetChanges = () => {
      if (residency === null) return;
      if (levelScopeKey() !== publishedScopeKey) publishLevelScope();
      const nextKey = admittedReadKey();
      if (nextKey === publishedAdmittedKey) return;
      publishedAdmittedKey = nextKey;
      residency.setChunks(admittedChunks());
    };
    const readRequestedTile = async (requestedTileId: string) => {
      readsInFlight.add(requestedTileId);
      try {
        const tile = await readTileOnce(requestedTileId);
        if (disposed) return;
        if (tile === null) { tileGaps.set(requestedTileId, tileAbsentFromCatalogReason); failedTileIds.add(requestedTileId); levelSet.tileFailed(requestedTileId); }
        else levelSet.tileReady(requestedTileId, terrainLocationOf(tile));
      } catch (error) {
        if (disposed) return;
        tileGaps.set(requestedTileId, tileFailureMessage(error));
        failedTileIds.add(requestedTileId);
        levelSet.tileFailed(requestedTileId);
      } finally {
        readsInFlight.delete(requestedTileId);
      }
      publishLevelSetChanges();
    };
    const readNewRequests = () => levelSet.requestedTileIds()
      .filter(requestedTileId => !readsInFlight.has(requestedTileId) && !failedTileIds.has(requestedTileId)).map(readRequestedTile);
    levelSet.advance(focusSource());
    await Promise.all(readNewRequests());
    const authoredAnchor = authoredAnchorPosition(selected.manifest);
    const residencySettings = worldResidencySettingsForChunkEdge(sourceDistanceToWorld(selected.grid.chunkEdgeSourceUnits));
    const activeTileSystems = createStreamedTileSystems({ scene, selectedTileId: tileId, signal: lifetime.signal, drawLimitRules: residencyDrawLimitRules(residencySettings),
      deferFlameMaterials: true, manifestOf: systemsTileId => tiles.get(systemsTileId)!.manifest, isDisposed: () => disposed || scene.isDisposed });
    tileSystems = activeTileSystems;
    publishLevelScope();
    publishedAdmittedKey = admittedReadKey();
    const activeResidency = createNativeTileChunkResidency<LoadedTileResidencyChunk>({
      scene, collisionWorld: context.world, settings: residencySettings,
      chunks: admittedChunks(), initialFocus: { x: authoredAnchor.x, y: authoredAnchor.y, z: authoredAnchor.z },
      focusPosition: () => context.focusPosition(),
      loadChunkCollision: (chunk, chunkSignal) => loadResidencyChunkCollision(tiles.get(chunk.tileId)!, chunk, chunkSignal),
      loadChunk: (chunk, chunkSignal) => loadResidencyChunk(scene, tiles.get(chunk.tileId)!, templatesFor(chunk.tileId), chunk, chunkSignal),
    });
    residency = activeResidency;
    let observedLevelSetRevision = levelSet.revision();
    levelObserver = scene.onBeforeRenderObservable.add(() => {
      levelSet.advance(focusSource());
      const revision = levelSet.revision();
      if (revision === observedLevelSetRevision) return;
      observedLevelSetRevision = revision;
      readNewRequests();
      publishLevelSetChanges();
    });
    stopChunkEvents = activeResidency.subscribeChunkEvents(activeTileSystems);
    await activeResidency.ready();
    if (disposed || scene.isDisposed) throw disposedDuringLoading();
    const startupResident = activeResidency.residentChunks();
    const selectedResident = startupResident.filter(({ chunk }) => chunk.tileId === tileId);
    const startupExtent = nativeMeshBounds(startupResident.flatMap(({ loaded }) => loaded.terrainMeshes));
    const placement = anchorOnChunkFloor(startupResident.map(({ chunk, loaded }) => ({ ...chunk, terrain: loaded.terrain })), selected.manifest, authoredAnchor,
      authored => collisionFloorBelow(context.world, authored, startupExtent));
    const anchorTerrain = placement.chunk.terrain;
    if (anchorTerrain === null) throw new Error(`Native tile anchor chunk ${placement.chunk.cellId} has no loaded terrain.`);
    const anchor = tileSpawnAnchor(selected.manifest, authoredAnchor, placement);
    const spawnCandidate = placement.floor.position;
    const bspChunks = selectedResident.flatMap(({ loaded }) => loaded.bspChunk === null ? [] : [loaded.bspChunk]);
    const attached = await activeTileSystems.attachSelectedTile();
    const selectedVisibility = attached.visibility.binding;
    const readTileChunks = () => [...tiles.values()].flatMap(tile => tile.chunks);
    const view: NativeTileSectionView = { kind: "native-tile-runtime", tileId, terrainChunks: describeTerrainChunks(selected.chunks), bspChunks, anchor,
      get models() { return describeTileModels(readTileChunks()); },
      get placements() { return describeTilePlacements(readTileChunks()); },
      get bsp() { return [...tiles.values()].flatMap(tile => describeTileBspRecords(tile.tileId, tile.chunks)); },
      terrain: { file: "terrain.glb", sha256: anchorTerrain.terrain.sha256, bytes: anchorTerrain.bytes },
      gaps: selected.manifest.gaps.filter(row => row.status !== "pass").map(describeNativeTileGapRow) };
    const residentTerrainExtent = () => {
      const residentTerrain = activeResidency.residentChunks().flatMap(({ loaded }) => loaded.terrainMeshes);
      return residentTerrain.length === 0 ? startupExtent : nativeMeshBounds(residentTerrain);
    };
    const streamedTiles = (): StreamedTileInspection[] => [...new Set([...tiles.keys(), ...tileGaps.keys()])].sort()
      .map(streamedTileId => ({ tileId: streamedTileId, chunkCount: tiles.get(streamedTileId)?.chunks.length ?? 0, gap: tileGaps.get(streamedTileId) ?? null,
        systems: activeTileSystems.inspection(streamedTileId) }));
    const residencyInspection = (): StreamedResidencyInspection => {
      const focus = focusSource();
      return { ...activeResidency.inspection(), focusTileId: seamlessTileIdOf(focus.x, focus.y), levelSet: levelSet.inspection() };
    };
    const inspection = (): NativeWorldSceneInspection => {
      const resident = activeResidency.residentChunks(), selectedNow = resident.filter(({ chunk }) => chunk.tileId === tileId);
      const residencyNow = residencyInspection();
      return {
        ...inspectNativeTileSection({ tileId, chunks: selected.chunks, terrainMeshes: selectedNow.flatMap(({ loaded }) => loaded.terrainMeshes),
          instances: selectedNow.flatMap(({ loaded }) => loaded.instances), bspChunks: selectedNow.flatMap(({ loaded }) => loaded.bspChunk === null ? [] : [loaded.bspChunk]),
          modelCount: templatesFor(tileId).loadedCount, disposed, anchor, systems: attached, loadedChunkCount: residencyNow.loadedChunkCount,
          countedMeshes: residentMeshes(resident), chunkFailures: activeTileSystems.inspection(tileId)?.chunkFailures ?? [] }),
        residency: residencyNow, streamedTiles: streamedTiles(),
      };
    };
    const flameDeclarationsByTile = new Map<string, ReturnType<typeof tileFlameDeclarations>>();
    const flameDeclarationsFor = (queriedTileId: string): ReturnType<typeof tileFlameDeclarations> | null => {
      let cached = flameDeclarationsByTile.get(queriedTileId);
      if (cached === undefined) {
        const tile = tiles.get(queriedTileId);
        if (tile === undefined) return null;
        cached = tileFlameDeclarations(tile.chunks);
        if (cached.kind === "gap" && !tileGaps.has(queriedTileId)) tileGaps.set(queriedTileId, cached.reason);
        flameDeclarationsByTile.set(queriedTileId, cached);
      }
      return cached;
    };
    const flameChunkOf = ({ chunk, loaded }: ResidentChunk<LoadedTileResidencyChunk>): NativeTileFlameChunk => ({
      cellId: chunk.cellId, tileId: chunk.tileId,
      instances: loaded.instances.filter(instance => isNativeFlamePlacement(instance.source)),
    });
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => [...levelSet.admittedTileIds()].sort().flatMap(admittedTileId => {
        const declarations = flameDeclarationsFor(admittedTileId);
        return declarations?.kind === "ok" ? declarations.declaredPlacementIds : [];
      }),
      tileSource: queriedTileId => {
        const tile = tiles.get(queriedTileId);
        const declarations = flameDeclarationsFor(queriedTileId);
        if (tile === undefined || declarations === null) return { kind: "absent" };
        if (declarations.kind === "gap") return declarations;
        if (declarations.flameModelArchive === null) return { kind: "absent" };
        return { kind: "source", tileId: queriedTileId, tileManifest: tile.manifest, flameModelArchive: declarations.flameModelArchive };
      },
      residentChunks: () => activeResidency.residentChunks().map(flameChunkOf),
      subscribeChunkEvents: listener => activeResidency.subscribeChunkEvents({
        chunkLoaded: residentChunk => listener.chunkLoaded(flameChunkOf(residentChunk)),
        chunkDisposed: ({ chunk }) => listener.chunkDisposed(chunk.cellId),
      }),
      releaseToStaticMeshMaterials: queriedTileId => activeTileSystems.releaseDeferredFlameMaterials(queriedTileId),
    };
    lifetime.signal.throwIfAborted();
    return { manifest: view, manifestSha256: selected.manifestSha256, terrainMeshes: [], supportMeshes: [], spawnCandidate,
      get minimum() { return residentTerrainExtent().minimum; }, get maximum() { return residentTerrainExtent().maximum; },
      tileMovers: attached.movers, tileVisibility: selectedVisibility === null ? null : { ...selectedVisibility, setCulling: activeTileSystems.setCulling },
      tileFlames, skyMaterialUniforms: attached.lighting.skyMaterialUniforms,
      staticPlacementIdOf: staticPlacementIdOfTiles(queriedTileId => tiles.get(queriedTileId)?.staticPlacementIdByExportIndex),
      inspection, dispose };
  } catch (error) { dispose(); throw error; }
}
