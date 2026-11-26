import { sourcePositionToWorld } from "../../world/sourceFrame";
import { seamlessTileIdOf } from "../../shared/seamlessMapIndex";
import type { CollisionCell } from "./movement/core/collisionCell";
import type { ChunkOwnershipRectangle } from "./movement/core/collisionCellOwnership";
import type { CollisionCellFootprint } from "./movement/core/collisionWorld";
import type { NativeTileSectorRange } from "./nativeTileChunkManifest";
import type { WorldResidencyFootprint } from "./worldResidencyRing";

interface TerrainHeightmapFrame {
  readonly locationX: number;
  readonly locationY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly heightmapWidth: number;
  readonly heightmapHeight: number;
}

export interface TileTerrainGrid extends TerrainHeightmapFrame {
  readonly quadsPerSector: number;
  readonly chunkEdgeSourceUnits: number;
}

export class NativeTileFootprintError extends Error {
  constructor(message: string) {
    super(`Native tile footprint: ${message}`);
    this.name = "NativeTileFootprintError";
  }
}

function heightmapSpan(frame: TerrainHeightmapFrame, firstColumn: number, firstRow: number, lastColumn: number, lastRow: number): CollisionCellFootprint {
  const sourceX = (column: number) => frame.locationX + (column - Math.floor(frame.heightmapWidth / 2)) * frame.scaleX;
  const sourceY = (row: number) => frame.locationY + (row - Math.floor(frame.heightmapHeight / 2)) * frame.scaleY;
  return { minimumX: sourceX(firstColumn), minimumY: sourceY(firstRow), maximumX: sourceX(lastColumn), maximumY: sourceY(lastRow) };
}

function cellHeightmapFrame(cell: CollisionCell): TerrainHeightmapFrame | null {
  const terrain = cell.terrain;
  if (terrain === null) return null;
  const [locationX, locationY] = terrain.location, [scaleX, scaleY] = terrain.terrainScale;
  return { locationX, locationY, scaleX, scaleY, heightmapWidth: terrain.heightmapWidth, heightmapHeight: terrain.heightmapHeight };
}

export function collisionCellTerrainFootprint(cell: CollisionCell): CollisionCellFootprint | null {
  const frame = cellHeightmapFrame(cell), terrain = cell.terrain;
  if (frame === null || terrain === null) return null;
  return heightmapSpan(frame, terrain.firstColumn, terrain.firstRow, terrain.firstColumn + terrain.columns - 1, terrain.firstRow + terrain.rows - 1);
}

function sectorSpanFootprint(grid: TileTerrainGrid, sectorRange: NativeTileSectorRange, lastVertexColumn: number, lastVertexRow: number): CollisionCellFootprint {
  return heightmapSpan(grid, sectorRange.firstColumn * grid.quadsPerSector, sectorRange.firstRow * grid.quadsPerSector,
    Math.min((sectorRange.lastColumn + 1) * grid.quadsPerSector, lastVertexColumn), Math.min((sectorRange.lastRow + 1) * grid.quadsPerSector, lastVertexRow));
}

export function chunkSourceFootprint(grid: TileTerrainGrid, sectorRange: NativeTileSectorRange): CollisionCellFootprint {
  return sectorSpanFootprint(grid, sectorRange, grid.heightmapWidth - 1, grid.heightmapHeight - 1);
}

function integerOwnership(span: CollisionCellFootprint): ChunkOwnershipRectangle {
  if (![span.minimumX, span.minimumY, span.maximumX, span.maximumY].every(Number.isSafeInteger)) {
    throw new NativeTileFootprintError(`chunk ownership ${JSON.stringify(span)} does not lie on integer source units.`);
  }
  const rectangle = { minimumX: Math.min(span.minimumX, span.maximumX), minimumY: Math.min(span.minimumY, span.maximumY),
    maximumX: Math.max(span.minimumX, span.maximumX), maximumY: Math.max(span.minimumY, span.maximumY) };
  if (!(rectangle.minimumX < rectangle.maximumX && rectangle.minimumY < rectangle.maximumY)) {
    throw new NativeTileFootprintError(`chunk ownership ${JSON.stringify(span)} is empty.`);
  }
  return rectangle;
}

export function chunkOwnershipRectangle(grid: TileTerrainGrid, sectorRange: NativeTileSectorRange): ChunkOwnershipRectangle {
  return integerOwnership(sectorSpanFootprint(grid, sectorRange, grid.heightmapWidth, grid.heightmapHeight));
}

export function collisionCellOwnership(cell: CollisionCell): ChunkOwnershipRectangle | null {
  const frame = cellHeightmapFrame(cell), terrain = cell.terrain;
  if (frame === null || terrain === null) return null;
  const lastColumn = terrain.firstColumn + terrain.columns - 1, lastRow = terrain.firstRow + terrain.rows - 1;
  return integerOwnership(heightmapSpan(frame, terrain.firstColumn, terrain.firstRow, lastColumn === frame.heightmapWidth - 1 ? frame.heightmapWidth : lastColumn,
    lastRow === frame.heightmapHeight - 1 ? frame.heightmapHeight : lastRow));
}

export function ownershipLiesInTile(tileId: string, rectangle: ChunkOwnershipRectangle): boolean {
  return seamlessTileIdOf(rectangle.minimumX, rectangle.minimumY) === tileId && seamlessTileIdOf(rectangle.maximumX - 1, rectangle.maximumY - 1) === tileId;
}

export function sameCollisionFootprint(left: CollisionCellFootprint, right: CollisionCellFootprint): boolean {
  return left.minimumX === right.minimumX && left.minimumY === right.minimumY && left.maximumX === right.maximumX && left.maximumY === right.maximumY;
}

export function tileTerrainGridFromProbeCell(cell: CollisionCell, sectorRange: NativeTileSectorRange): TileTerrainGrid {
  const terrain = cell.terrain;
  if (terrain === null) throw new NativeTileFootprintError(`probe cell ${cell.cellId} holds no terrain.`);
  const sectorColumns = sectorRange.lastColumn - sectorRange.firstColumn + 1, sectorRows = sectorRange.lastRow - sectorRange.firstRow + 1;
  const quadsPerSector = (terrain.columns - 1) / sectorColumns;
  if (!Number.isSafeInteger(quadsPerSector) || quadsPerSector < 1 || (terrain.rows - 1) / sectorRows !== quadsPerSector) {
    throw new NativeTileFootprintError(`probe cell ${cell.cellId} spans ${terrain.columns}x${terrain.rows} vertices over ${sectorColumns}x${sectorRows} sectors.`);
  }
  const [locationX, locationY] = terrain.location, [scaleX, scaleY] = terrain.terrainScale;
  const grid: TileTerrainGrid = { locationX, locationY, scaleX, scaleY, heightmapWidth: terrain.heightmapWidth, heightmapHeight: terrain.heightmapHeight,
    quadsPerSector, chunkEdgeSourceUnits: (terrain.columns - 1) * scaleX };
  const decoded = collisionCellTerrainFootprint(cell)!;
  if (!sameCollisionFootprint(chunkSourceFootprint(grid, sectorRange), decoded)) {
    throw new NativeTileFootprintError(`probe cell ${cell.cellId} footprint differs from its sector range rule.`);
  }
  return grid;
}

export function residencyFootprintFromSource(footprint: CollisionCellFootprint): WorldResidencyFootprint {
  const minimum = sourcePositionToWorld({ x: footprint.minimumX, y: footprint.minimumY, z: 0 });
  const maximum = sourcePositionToWorld({ x: footprint.maximumX, y: footprint.maximumY, z: 0 });
  return { minimumX: minimum.x, minimumZ: minimum.z, maximumX: maximum.x, maximumZ: maximum.z };
}
