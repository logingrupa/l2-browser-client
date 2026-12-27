import { readTileChunkManifests } from "../scene/world/nativeTileChunkContents";
import { readNativeTileManifest } from "../scene/world/nativeTileManifest";
import { singleTileLevelScope, type CollisionWorld } from "../scene/world/movement/core/collisionWorld";
import { loadChunkCollisionCell, loadCollisionTile } from "../scene/world/movement/loadCollisionCells";
import { collisionCellOwnership } from "../scene/world/nativeTileChunkFootprints";
import { staticPlacementIdsByExportIndex } from "../scene/world/nativeTileStaticPlacements";
import { seededAnchorPosition } from "../scene/world/seamlessLevelAnchor";

export interface TileCollisionChunkGap {
  readonly chunkId: string;
  readonly reason: string;
}

export interface TileCollisionLoad {
  readonly tileId: string;
  readonly residentCellIds: readonly string[];
  readonly chunkGaps: readonly TileCollisionChunkGap[];
  readonly placementIdByExportIndex: ReadonlyMap<number, string>;
}

const collisionResourceKind = "native-tile-collision";
const chunkCollisionAbsentReason = "chunk-collision-resource-absent";
const cellTerrainAbsentReason = "collision-cell-terrain-absent";

class TileCollisionLoadError extends Error {
  constructor(tileId: string, message: string) {
    super(`Tile ${tileId} collision: ${message}`);
    this.name = "TileCollisionLoadError";
  }
}

export async function loadTileCollisionCells(world: CollisionWorld, tileId: string, signal: AbortSignal): Promise<TileCollisionLoad> {
  const pinned = await readNativeTileManifest(tileId, signal);
  if (pinned === null) throw new TileCollisionLoadError(tileId, "the served catalog lists no tile record.");
  const tileCollision = pinned.manifest.resources.find(resource => resource.kind === collisionResourceKind);
  if (tileCollision === undefined) throw new TileCollisionLoadError(tileId, `the tile manifest pins no ${collisionResourceKind} resource.`);
  const chunks = await readTileChunkManifests(pinned.manifest, signal);
  const chunkGaps: TileCollisionChunkGap[] = chunks.filter(chunk => chunk.collision === null).map(chunk => ({ chunkId: chunk.chunkId, reason: chunkCollisionAbsentReason }));
  const [collisionTile, decodedChunks] = await Promise.all([loadCollisionTile(tileId, tileCollision, signal),
    Promise.all(chunks.flatMap(chunk => chunk.collision === null ? [] : [loadChunkCollisionCell(chunk, signal).then(cell => ({ chunkId: chunk.chunkId, cell }))]))]);
  signal.throwIfAborted();
  const ownedCells = decodedChunks.flatMap(({ chunkId, cell }) => {
    const ownership = collisionCellOwnership(cell);
    if (ownership === null || cell.terrain === null) { chunkGaps.push({ chunkId, reason: cellTerrainAbsentReason }); return []; }
    return [{ cell, terrain: cell.terrain, ownership }];
  });
  for (const { cell, ownership } of ownedCells) world.requireCell(cell.cellId, ownership);
  for (const { cell } of ownedCells) world.addCell(cell.cellId, cell);
  const mainTerrain = ownedCells[0]?.terrain;
  if (mainTerrain !== undefined) {
    world.setCollisionTile(collisionTile);
    world.setLevelScope(singleTileLevelScope(tileId, mainTerrain, seededAnchorPosition({ x: mainTerrain.location[0], y: mainTerrain.location[1] }),
      ownedCells.map(({ cell, ownership }) => ({ cellId: cell.cellId, tileId, ownership }))));
  }
  return { tileId, residentCellIds: ownedCells.map(({ cell }) => cell.cellId), chunkGaps, placementIdByExportIndex: staticPlacementIdsByExportIndex(tileId, chunks) };
}
