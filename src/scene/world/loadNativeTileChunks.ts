import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { Scene } from "@babylonjs/core/scene";
import { nativeMeshBounds, type NativeSection } from "./nativeWorldGeometry";
import type { NativeTileBspRecord, NativeTileSectionViewModel, NativeTileSectionViewResource } from "./nativeTileSectionViewFields";
import { attachNativeTileSystems, createTileChunkFailureLog, type AttachedNativeTileSystems, type NativeTileChunkSystemContents } from "./attachNativeTileSystems";
import type { NativeBspNodeRange, NativeBspSection } from "./nativeBspResources";
import { collisionCellContextFor } from "./movement/collisionCellContext";
import type { CollisionPrimitive } from "./movement/core/collisionTrace";
import {
  anchorOnChunkFloor, authoredAnchorPosition, collisionFloorBelow, describeTerrainChunks, describeTileBspRecords, describeTileModels, describeTilePlacements,
  loadChunkBsp, loadChunkTerrain, loadTileModelTemplate, tileSpawnAnchor,
  type LoadedChunkTerrain, type TileSpawnAnchorRule,
} from "./nativeTileChunkContents";
import { inspectNativeTileSection } from "./nativeTileSectionInspection";
import { nativeTileCollisionCellId } from "./movement/nativeTileCollisionCellId";
import {
  isNativeFlamePlacement, tileFlameDeclarations, type NativeTileFlameChunk, type NativeTileFlameSource,
} from "./nativeTileFlamePlan";
import { disposeNativeModelInstances, instantiateNativeModelPlacements, type NativeModelInstance } from "./nativeModelPlacements";
import {
  describeNativeTileGapRow, type NativeTileChunkManifest, type NativeTileChunkModel, type NativeTileChunkPlacement, type NativeTileChunkTerrain,
  type NativeTileVector,
} from "./nativeTileChunkManifest";
import { loadResidencyTileCollisionWorld, readResidencyTile } from "./nativeTileResidencyTiles";
import { streamNativeTileChunks } from "./streamNativeTileChunks";
import { staticPlacementIdOfTiles } from "./nativeTileStaticPlacements";

export interface NativeTileTerrainChunk {
  readonly chunkId: string;
  readonly terrain: NativeTileChunkTerrain | null;
  readonly gaps: readonly string[];
}

export interface NativeTileSpawnAnchor {
  readonly playerStart: string;
  readonly authoredSourceLocation: NativeTileVector;
  readonly anchorChunk: { readonly tileId: string; readonly chunkId: string };
  readonly floorPosition: readonly number[];
  readonly floorPrimitiveKind: CollisionPrimitive["kind"];
  readonly authoredHeightAboveFloorMetres: number;
  readonly rule: TileSpawnAnchorRule;
}

export interface NativeTileBspChunk {
  readonly chunkId: string;
  readonly resource: string;
  readonly sections: readonly NativeBspSection[];
  readonly nodeRanges: readonly NativeBspNodeRange[];
  readonly meshes: readonly AbstractMesh[];
}

export interface NativeTileSectionView {
  readonly kind: "native-tile-runtime";
  readonly tileId: string;
  readonly terrain: NativeTileSectionViewResource;
  readonly models: readonly NativeTileSectionViewModel[];
  readonly placements: readonly NativeTileChunkPlacement[];
  readonly bsp: readonly NativeTileBspRecord[];
  readonly terrainChunks: readonly NativeTileTerrainChunk[];
  readonly bspChunks: readonly NativeTileBspChunk[];
  readonly anchor: NativeTileSpawnAnchor;
  readonly gaps: readonly string[];
}

const disposedDuringLoading = () => new Error("Native tile was disposed during loading.");

function tileModelsById(chunks: readonly NativeTileChunkManifest[]): ReadonlyMap<string, NativeTileChunkModel> {
  const models = new Map<string, NativeTileChunkModel>(), placementIds = new Set<string>();
  for (const model of chunks.flatMap(chunk => chunk.models)) {
    const listed = models.get(model.id);
    if (listed && listed.archiveSha256 !== model.archiveSha256) throw new Error(`Native tile lists model ${model.id} with two archives.`);
    models.set(model.id, listed ?? model);
    for (const placement of model.placements) {
      if (placementIds.has(placement.id)) throw new Error(`Native tile lists placement ${placement.id} twice.`);
      placementIds.add(placement.id);
    }
  }
  return models;
}

function chunkSystemContentsOfTile(chunks: readonly NativeTileChunkManifest[], terrainMeshesByChunkId: ReadonlyMap<string, readonly AbstractMesh[]>,
  bspChunks: readonly NativeTileBspChunk[], instances: readonly NativeModelInstance<NativeTileChunkPlacement>[]): NativeTileChunkSystemContents[] {
  const chunkIdByPlacementId = new Map(chunks.flatMap(chunk => chunk.models.flatMap(model => model.placements.map(placement => [placement.id, chunk.chunkId] as const))));
  return chunks.map(chunk => ({ chunkId: chunk.chunkId, bspChunk: bspChunks.find(bspChunk => bspChunk.chunkId === chunk.chunkId) ?? null,
    instances: instances.filter(instance => chunkIdByPlacementId.get(instance.source.id) === chunk.chunkId), terrainMeshes: terrainMeshesByChunkId.get(chunk.chunkId) ?? [] }));
}

export async function loadNativeTileChunks(scene: Scene, signal: AbortSignal, tileId: string): Promise<NativeSection | null> {
  signal.throwIfAborted();
  if (scene.isDisposed || !scene.useRightHandedSystem) throw new Error("Native tile requires a live right-handed scene.");
  const collisionCellContext = collisionCellContextFor(scene);
  if (collisionCellContext !== null) return streamNativeTileChunks(scene, signal, tileId, collisionCellContext);
  const lifetime = new AbortController(), containers: AssetContainer[] = [], templates = new Map<string, AssetContainer>();
  const instances: NativeModelInstance<NativeTileChunkPlacement>[] = [];
  let systems: AttachedNativeTileSystems | null = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true; lifetime.abort(); signal.removeEventListener("abort", dispose);
    scene.onDisposeObservable.remove(observer);
    systems?.dispose();
    disposeNativeModelInstances(instances);
    for (const container of [...containers, ...templates.values()]) container.dispose();
  };
  const observer = scene.onDisposeObservable.addOnce(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  try {
    const tile = await readResidencyTile(tileId, lifetime.signal);
    if (!tile) { dispose(); return null; }
    const { manifest, chunks } = tile;
    const loaded: LoadedChunkTerrain[] = [], terrainMeshesByChunkId = new Map<string, readonly AbstractMesh[]>();
    const loadedTerrainByChunkId = new Map<string, LoadedChunkTerrain>();
    for (const chunk of chunks) {
      if (!chunk.terrain) continue;
      const terrain = await loadChunkTerrain(scene, chunk, chunk.terrain, lifetime.signal);
      if (disposed || scene.isDisposed) { terrain.container.dispose(); throw disposedDuringLoading(); }
      containers.push(terrain.container);
      for (const mesh of terrain.meshes) mesh.metadata = { ...mesh.metadata, worldSupportsWalking: true };
      loaded.push(terrain);
      loadedTerrainByChunkId.set(chunk.chunkId, terrain);
      terrainMeshesByChunkId.set(chunk.chunkId, terrain.meshes);
    }
    const anchorCollisionWorld = await loadResidencyTileCollisionWorld(tile, lifetime.signal);
    const authoredAnchor = authoredAnchorPosition(manifest);
    const terrainExtent = nativeMeshBounds(loaded.flatMap(entry => entry.meshes));
    const placement = anchorOnChunkFloor(tile.residencyChunks, manifest, authoredAnchor,
      authored => collisionFloorBelow(anchorCollisionWorld, authored, terrainExtent));
    const anchorTerrain = loadedTerrainByChunkId.get(placement.chunk.chunkId);
    if (anchorTerrain === undefined) throw new Error(`Native tile anchor chunk ${placement.chunk.chunkId} has no loaded terrain.`);
    const anchor = tileSpawnAnchor(manifest, authoredAnchor, placement);
    const spawnCandidate = placement.floor.position;
    for (const model of tileModelsById(chunks).values()) {
      const template = await loadTileModelTemplate(scene, model, lifetime.signal);
      if (disposed || scene.isDisposed) { template.dispose(); throw disposedDuringLoading(); }
      templates.set(model.id, template);
    }
    instances.push(...instantiateNativeModelPlacements(scene, templates, chunks.flatMap(chunk => chunk.models.flatMap(model => model.placements))));
    const bspChunks: NativeTileBspChunk[] = [];
    for (const chunk of chunks) {
      if (!chunk.bsp) continue;
      const { container, chunk: bspChunk } = await loadChunkBsp(scene, tileId, chunk.chunkId, chunk.bsp, lifetime.signal);
      if (disposed || scene.isDisposed) { container.dispose(); throw disposedDuringLoading(); }
      containers.push(container);
      bspChunks.push(bspChunk);
    }
    const terrainMeshes = loaded.flatMap(entry => entry.meshes);
    const initialChunks = chunkSystemContentsOfTile(chunks, terrainMeshesByChunkId, bspChunks, instances);
    const attached = await attachNativeTileSystems(scene, manifest,
      { viewFogRole: "view-tile", initialChunks, drawLimitRules: [], deferFlameMaterials: true }, lifetime.signal,
      () => disposed || scene.isDisposed);
    systems = attached;
    for (const container of containers) container.addAllToScene();
    const flameDeclarations = tileFlameDeclarations(chunks);
    const chunkFailures = createTileChunkFailureLog();
    const staticFlameChunks: readonly NativeTileFlameChunk[] = initialChunks.map(contents => ({
      cellId: nativeTileCollisionCellId(tileId, contents.chunkId), tileId,
      instances: contents.instances.filter(instance => isNativeFlamePlacement(instance.source)),
    }));
    const tileFlames: NativeTileFlameSource = {
      declaredPlacementIds: () => flameDeclarations.kind === "ok" ? flameDeclarations.declaredPlacementIds : [],
      tileSource: queriedTileId => {
        if (queriedTileId !== tileId) return { kind: "absent" };
        if (flameDeclarations.kind === "gap") return flameDeclarations;
        if (flameDeclarations.flameModelArchive === null) return { kind: "absent" };
        return { kind: "source", tileId, tileManifest: manifest, flameModelArchive: flameDeclarations.flameModelArchive };
      },
      residentChunks: () => staticFlameChunks,
      subscribeChunkEvents: () => () => {},
      releaseToStaticMeshMaterials: queriedTileId => {
        if (queriedTileId === undefined || queriedTileId === tileId) {
          void attached.releaseDeferredFlameMaterials(chunkFailures.record);
        }
      },
    };
    const view: NativeTileSectionView = { kind: "native-tile-runtime", tileId, terrainChunks: describeTerrainChunks(chunks), bspChunks, anchor,
      models: describeTileModels(chunks), placements: describeTilePlacements(chunks), bsp: describeTileBspRecords(tileId, chunks),
      terrain: { file: "terrain.glb", sha256: anchorTerrain.terrain.sha256, bytes: anchorTerrain.bytes },
      gaps: manifest.gaps.filter(row => row.status !== "pass").map(describeNativeTileGapRow) };
    const extent = nativeMeshBounds(terrainMeshes);
    const countedMeshes = () => [...terrainMeshes, ...bspChunks.flatMap(chunk => chunk.meshes), ...instances.flatMap(instance => instance.root.getChildMeshes())];
    lifetime.signal.throwIfAborted();
    return { manifest: view, manifestSha256: tile.manifestSha256, terrainMeshes, supportMeshes: [], ...extent, spawnCandidate,
      tileMovers: attached.movers, tileVisibility: attached.visibility.binding, tileFlames, skyMaterialUniforms: attached.lighting.skyMaterialUniforms,
      staticPlacementIdOf: staticPlacementIdOfTiles(queriedTileId => queriedTileId === tileId ? tile.staticPlacementIdByExportIndex : undefined),
      inspection: () => inspectNativeTileSection({ tileId, chunks, terrainMeshes, instances, bspChunks, modelCount: templates.size, disposed, anchor,
        systems: attached, loadedChunkCount: chunks.length, countedMeshes: countedMeshes(), chunkFailures: chunkFailures.entries() }),
      dispose };
  } catch (error) { dispose(); throw error; }
}
