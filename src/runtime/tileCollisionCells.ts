import { readTileChunkManifests } from "../scene/world/nativeTileChunkContents";
import { readNativeTileManifest } from "../scene/world/nativeTileManifest";
import type { CollisionWorld } from "../scene/world/movement/core/collisionWorld";
import { loadChunkCollisionCell, loadCollisionTile, pinnedCollisionTreeSha256s } from "../scene/world/movement/loadCollisionCells";
import { collisionCellOwnership } from "../scene/world/nativeTileChunkFootprints";

export interface TileCollisionChunkGap {
  readonly chunkId: string;
  readonly reason: string;
}

export interface TileCollisionLoad {
  readonly tileId: string;
  readonly residentCellIds: readonly string[];
  readonly chunkGaps: readonly TileCollisionChunkGap[];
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
  const chunks = await readTileChunkManifests(pinned.manifest, signal), pinnedCollisionTrees = pinnedCollisionTreeSha256s(pinned.manifest);
  const chunkGaps: TileCollisionChunkGap[] = chunks.filter(chunk => chunk.collision === null).map(chunk => ({ chunkId: chunk.chunkId, reason: chunkCollisionAbsentReason }));
  const [collisionTile, decodedChunks] = await Promise.all([loadCollisionTile(tileId, tileCollision, pinnedCollisionTrees, signal),
    Promise.all(chunks.flatMap(chunk => chunk.collision === null ? [] :
      [loadChunkCollisionCell(chunk, pinnedCollisionTrees, signal).then(cell => ({ chunkId: chunk.chunkId, cell }))]))]);
  signal.throwIfAborted();
  const ownedCells = decodedChunks.flatMap(({ chunkId, cell }) => {
    const ownership = collisionCellOwnership(cell);
    if (ownership === null) { chunkGaps.push({ chunkId, reason: cellTerrainAbsentReason }); return []; }
    return [{ cell, ownership }];
  });
  for (const { cell, ownership } of ownedCells) world.requireCell(cell.cellId, ownership);
  for (const { cell } of ownedCells) world.addCell(cell.cellId, cell);
  if (ownedCells.length > 0) world.setCollisionTile(collisionTile);
  return { tileId, residentCellIds: ownedCells.map(({ cell }) => cell.cellId), chunkGaps };
}
