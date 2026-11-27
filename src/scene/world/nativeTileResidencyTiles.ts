import { createCollisionWorld, type CollisionCellFootprint, type CollisionWorld } from "./movement/core/collisionWorld";
import type { CollisionTile } from "./movement/core/collisionCell";
import { loadChunkCollisionCell, loadCollisionTile, nativeTileCollisionCellId, pinnedCollisionTreeSha256s } from "./movement/loadCollisionCells";
import { readTileChunkManifests } from "./nativeTileChunkContents";
import {
  chunkOwnershipRectangle, chunkSourceFootprint, ownershipLiesInTile, residencyFootprintFromSource, tileTerrainGridFromProbeCell, type TileTerrainGrid,
} from "./nativeTileChunkFootprints";
import type { NativeTileChunkManifest } from "./nativeTileChunkManifest";
import { readNativeTileManifest, type NativeTileManifest, type NativeTileResource } from "./nativeTileManifest";
import type { ResidencyChunk } from "./nativeTileChunkResidency";

export interface ResidencyTile {
  readonly tileId: string;
  readonly manifest: NativeTileManifest;
  readonly manifestSha256: string;
  readonly chunks: readonly NativeTileChunkManifest[];
  readonly chunkManifestsById: ReadonlyMap<string, NativeTileChunkManifest>;
  readonly tileCollision: NativeTileResource;
  readonly pinnedCollisionTrees: ReadonlySet<string>;
  readonly grid: TileTerrainGrid;
  readonly residencyChunks: readonly ResidencyChunk[];
  readonly expectedSourceFootprints: ReadonlyMap<string, CollisionCellFootprint>;
  readonly ownershipGap: string | null;
  collisionTile(): Promise<CollisionTile>;
}

const tileCollisionResourceKind = "native-tile-collision";
const tileIdPattern = /^\d{2}_\d{2}$/;
const chunkOwnershipOutsideTileGapPrefix = "chunk-ownership-outside-tile:";

export async function readResidencyTile(tileId: string, lifetimeSignal: AbortSignal): Promise<ResidencyTile | null> {
  if (!tileIdPattern.test(tileId)) throw new Error(`Residency tile id ${JSON.stringify(tileId)} is not XX_YY.`);
  const pinned = await readNativeTileManifest(tileId, lifetimeSignal);
  if (pinned === null) return null;
  const manifest = pinned.manifest;
  const tileCollision = manifest.resources.find(resource => resource.kind === tileCollisionResourceKind);
  if (tileCollision === undefined) throw new Error(`Native tile ${tileId} pins no ${tileCollisionResourceKind} resource.`);
  const chunks = await readTileChunkManifests(manifest, lifetimeSignal), pinnedCollisionTrees = pinnedCollisionTreeSha256s(manifest);
  const probeChunk = chunks.find(chunk => chunk.collision !== null);
  if (probeChunk === undefined) throw new Error(`Native tile ${tileId} has no chunk collision resource to derive its chunk footprints.`);
  const grid = tileTerrainGridFromProbeCell(await loadChunkCollisionCell(probeChunk, pinnedCollisionTrees, lifetimeSignal), probeChunk.sectorRange);
  const expectedSourceFootprints = new Map(chunks.map(chunk => [chunk.chunkId, chunkSourceFootprint(grid, chunk.sectorRange)]));
  const residencyChunks = chunks.map(chunk => {
    const ownership = chunkOwnershipRectangle(grid, chunk.sectorRange);
    return { tileId, chunkId: chunk.chunkId, cellId: nativeTileCollisionCellId(tileId, chunk.chunkId),
      footprint: residencyFootprintFromSource(expectedSourceFootprints.get(chunk.chunkId)!), ownership: ownershipLiesInTile(tileId, ownership) ? ownership : null };
  });
  const ownershipGap = residencyChunks.some(chunk => chunk.ownership === null) ? `${chunkOwnershipOutsideTileGapPrefix}${tileId}` : null;
  let collisionTileLoad: Promise<CollisionTile> | null = null;
  return { tileId, manifest, manifestSha256: pinned.manifestSha256, chunks, chunkManifestsById: new Map(chunks.map(chunk => [chunk.chunkId, chunk])),
    tileCollision, pinnedCollisionTrees, grid, residencyChunks, expectedSourceFootprints, ownershipGap,
    collisionTile: () => collisionTileLoad ??= loadCollisionTile(tileId, tileCollision, pinnedCollisionTrees, lifetimeSignal) };
}

export async function loadResidencyTileCollisionWorld(tile: ResidencyTile, signal: AbortSignal): Promise<CollisionWorld> {
  const world = createCollisionWorld();
  const collisionChunks = tile.chunks.filter(chunk => chunk.collision !== null);
  const [cells, collisionTile] = await Promise.all([Promise.all(collisionChunks.map(chunk => loadChunkCollisionCell(chunk, tile.pinnedCollisionTrees, signal))), tile.collisionTile()]);
  signal.throwIfAborted();
  const ownershipByChunkId = new Map(tile.residencyChunks.map(chunk => [chunk.chunkId, chunk.ownership]));
  cells.forEach((cell, index) => world.requireCell(cell.cellId, ownershipByChunkId.get(collisionChunks[index]!.chunkId) ?? null));
  for (const cell of cells) world.addCell(cell.cellId, cell);
  if (cells.length > 0) world.setCollisionTile(collisionTile);
  return world;
}
