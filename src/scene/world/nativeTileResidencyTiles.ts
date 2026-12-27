import { seamlessTileSourceRectangle } from "../../shared/seamlessMapIndex";
import { createCollisionWorld, singleTileLevelScope, type CollisionCellFootprint, type CollisionWorld } from "./movement/core/collisionWorld";
import type { CollisionTerrainPlacement, CollisionTile } from "./movement/core/collisionCell";
import { loadChunkCollisionCell, loadCollisionTile } from "./movement/loadCollisionCells";
import { nativeTileCollisionCellId } from "./movement/nativeTileCollisionCellId";
import { readTileChunkManifests } from "./nativeTileChunkContents";
import {
  chunkOwnershipRectangle, chunkSourceFootprint, ownershipLiesInTile, residencyFootprintFromSource, tileTerrainGridFromProbeCell, type TileTerrainGrid,
} from "./nativeTileChunkFootprints";
import type { NativeTileChunkManifest } from "./nativeTileChunkManifest";
import { readNativeTileManifest, type NativeTileManifest, type NativeTileResource } from "./nativeTileManifest";
import type { ResidencyChunk } from "./nativeTileChunkResidency";
import { staticPlacementIdsByExportIndex } from "./nativeTileStaticPlacements";
import { seededAnchorPosition } from "./seamlessLevelAnchor";

export interface ResidencyTile {
  readonly tileId: string;
  readonly manifest: NativeTileManifest;
  readonly manifestSha256: string;
  readonly chunks: readonly NativeTileChunkManifest[];
  readonly chunkManifestsById: ReadonlyMap<string, NativeTileChunkManifest>;
  readonly staticPlacementIdByExportIndex: ReadonlyMap<number, string>;
  readonly tileCollision: NativeTileResource;
  readonly grid: TileTerrainGrid;
  readonly terrainPlacement: CollisionTerrainPlacement;
  readonly residencyChunks: readonly ResidencyChunk[];
  readonly expectedSourceFootprints: ReadonlyMap<string, CollisionCellFootprint>;
  readonly ownershipGap: string | null;
  collisionTile(): Promise<CollisionTile>;
}

const tileCollisionResourceKind = "native-tile-collision";
const tileIdPattern = /^\d{2}_\d{2}$/;
const chunkOwnershipOutsideTileGapPrefix = "chunk-ownership-outside-tile:";

function footprintEnclosingTile(tileId: string, chunkFootprint: CollisionCellFootprint): CollisionCellFootprint {
  const tile = seamlessTileSourceRectangle(tileId);
  return { minimumX: Math.min(chunkFootprint.minimumX, tile.minimumX), minimumY: Math.min(chunkFootprint.minimumY, tile.minimumY),
    maximumX: Math.max(chunkFootprint.maximumX, tile.maximumX), maximumY: Math.max(chunkFootprint.maximumY, tile.maximumY) };
}

export async function readResidencyTile(tileId: string, lifetimeSignal: AbortSignal): Promise<ResidencyTile | null> {
  if (!tileIdPattern.test(tileId)) throw new Error(`Residency tile id ${JSON.stringify(tileId)} is not XX_YY.`);
  const pinned = await readNativeTileManifest(tileId, lifetimeSignal);
  if (pinned === null) return null;
  const manifest = pinned.manifest;
  const tileCollision = manifest.resources.find(resource => resource.kind === tileCollisionResourceKind);
  if (tileCollision === undefined) throw new Error(`Native tile ${tileId} pins no ${tileCollisionResourceKind} resource.`);
  const chunks = await readTileChunkManifests(manifest, lifetimeSignal);
  const probeChunk = chunks.find(chunk => chunk.collision !== null);
  if (probeChunk === undefined) throw new Error(`Native tile ${tileId} has no chunk collision resource to derive its chunk footprints.`);
  const probeCell = await loadChunkCollisionCell(probeChunk, lifetimeSignal);
  const grid = tileTerrainGridFromProbeCell(probeCell, probeChunk.sectorRange);
  const { location, terrainScale, heightmapWidth, heightmapHeight } = probeCell.terrain!;
  const expectedSourceFootprints = new Map(chunks.map(chunk => [chunk.chunkId, chunkSourceFootprint(grid, chunk.sectorRange)]));
  const residencyChunks = chunks.map(chunk => {
    const ownership = chunkOwnershipRectangle(grid, chunk.sectorRange), ownershipInTile = ownershipLiesInTile(tileId, ownership);
    const sourceFootprint = expectedSourceFootprints.get(chunk.chunkId)!;
    return { tileId, chunkId: chunk.chunkId, cellId: nativeTileCollisionCellId(tileId, chunk.chunkId),
      footprint: residencyFootprintFromSource(ownershipInTile ? sourceFootprint : footprintEnclosingTile(tileId, sourceFootprint)),
      ownership: ownershipInTile ? ownership : null };
  });
  const ownershipGap = residencyChunks.some(chunk => chunk.ownership === null) ? `${chunkOwnershipOutsideTileGapPrefix}${tileId}` : null;
  let collisionTileLoad: Promise<CollisionTile> | null = null;
  return { tileId, manifest, manifestSha256: pinned.manifestSha256, chunks, chunkManifestsById: new Map(chunks.map(chunk => [chunk.chunkId, chunk])),
    staticPlacementIdByExportIndex: staticPlacementIdsByExportIndex(tileId, chunks),
    tileCollision, grid, terrainPlacement: { location, terrainScale, heightmapWidth, heightmapHeight }, residencyChunks, expectedSourceFootprints, ownershipGap,
    collisionTile: () => collisionTileLoad ??= loadCollisionTile(tileId, tileCollision, lifetimeSignal) };
}

export async function loadResidencyTileCollisionWorld(tile: ResidencyTile, signal: AbortSignal): Promise<CollisionWorld> {
  const world = createCollisionWorld();
  const collisionChunks = tile.chunks.filter(chunk => chunk.collision !== null);
  const [cells, collisionTile] = await Promise.all([Promise.all(collisionChunks.map(chunk => loadChunkCollisionCell(chunk, signal))), tile.collisionTile()]);
  signal.throwIfAborted();
  const ownershipByChunkId = new Map(tile.residencyChunks.map(chunk => [chunk.chunkId, chunk.ownership]));
  cells.forEach((cell, index) => world.requireCell(cell.cellId, ownershipByChunkId.get(collisionChunks[index]!.chunkId) ?? null));
  for (const cell of cells) world.addCell(cell.cellId, cell);
  if (cells.length === 0) return world;
  const { location } = tile.terrainPlacement;
  world.setCollisionTile(collisionTile);
  world.setLevelScope(singleTileLevelScope(tile.tileId, tile.terrainPlacement, seededAnchorPosition({ x: location[0], y: location[1] }),
    tile.residencyChunks));
  return world;
}
