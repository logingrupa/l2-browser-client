import type { Vector3 } from "../../../../shared/math/vector3";
import type { CollisionCell, CollisionTerrain } from "./collisionCell";
import type { TerrainQuadGrid } from "./terrainSweepQuadWindow";
import {
  sameTerrainFrame, terrainFrame, terrainLocalToWorld, terrainQuadTriangles, terrainWorldToLocal, type TerrainFrame, type TerrainSweepQuad,
} from "./terrainTrace";
import { terrainWindowVertexTile, type TerrainWindowPlacement } from "./terrainWindowPlacement";

export interface TerrainWindowQuad extends TerrainSweepQuad {
  readonly tileId: string;
  readonly cellId: string;
  readonly cellQuadIndex: number;
}

export interface TerrainWindowVertices {
  readonly placement: TerrainWindowPlacement;
  readonly frame: TerrainFrame;
  readonly grid: TerrainQuadGrid;
  vertexAt(windowColumn: number, windowRow: number): Vector3 | null;
  quadAt(windowColumn: number, windowRow: number): TerrainWindowQuad | null;
}

interface TerrainCell {
  readonly cellId: string;
  readonly terrain: CollisionTerrain;
  readonly frame: TerrainFrame;
}

const frameByTerrain = new WeakMap<CollisionTerrain, TerrainFrame>();

function cachedTerrainFrame(terrain: CollisionTerrain): TerrainFrame {
  let frame = frameByTerrain.get(terrain);
  if (frame === undefined) { frame = terrainFrame(terrain); frameByTerrain.set(terrain, frame); }
  return frame;
}

const cellQuadIndexOf = (terrain: CollisionTerrain, columnInCell: number, rowInCell: number) => rowInCell * (terrain.columns - 1) + columnInCell;

const coversVertex = (terrain: CollisionTerrain, tileColumn: number, tileRow: number) =>
  tileColumn >= terrain.firstColumn && tileColumn < terrain.firstColumn + terrain.columns && tileRow >= terrain.firstRow && tileRow < terrain.firstRow + terrain.rows;

const ownsQuadOnAxis = (firstVertex: number, vertexCount: number, quadIndex: number, heightmapSize: number) =>
  quadIndex >= firstVertex && (quadIndex < firstVertex + vertexCount - 1 || (quadIndex === heightmapSize - 1 && quadIndex === firstVertex + vertexCount - 1));

const ownsQuad = (terrain: CollisionTerrain, tileColumn: number, tileRow: number) =>
  ownsQuadOnAxis(terrain.firstColumn, terrain.columns, tileColumn, terrain.heightmapWidth) && ownsQuadOnAxis(terrain.firstRow, terrain.rows, tileRow, terrain.heightmapHeight);

interface OwnedQuadBits {
  readonly cellQuadIndex: number;
  readonly visible: boolean;
  readonly edgeTurned: boolean;
}

function ownedQuadBits(terrain: CollisionTerrain, tileColumn: number, tileRow: number): OwnedQuadBits | null {
  const columnInCell = tileColumn - terrain.firstColumn, rowInCell = tileRow - terrain.firstRow;
  const onLastColumn = tileColumn === terrain.heightmapWidth - 1, onLastRow = tileRow === terrain.heightmapHeight - 1;
  if (!onLastColumn && !onLastRow) {
    const cellQuadIndex = cellQuadIndexOf(terrain, columnInCell, rowInCell);
    return { cellQuadIndex, visible: terrain.quadVisibility[cellQuadIndex] === 1, edgeTurned: terrain.edgeTurn[cellQuadIndex] === 1 };
  }
  const border = terrain.windowBorderEdgeTurn;
  if (border.status === "unserved") return null;
  const interiorQuadCount = terrain.edgeTurn.length;
  return onLastRow
    ? { cellQuadIndex: interiorQuadCount + border.lastColumn.length + columnInCell, visible: true, edgeTurned: border.lastRow[columnInCell] === 1 }
    : { cellQuadIndex: interiorQuadCount + rowInCell, visible: true, edgeTurned: border.lastColumn[rowInCell] === 1 };
}

export function terrainWindowVertexHasResidentCell(placement: TerrainWindowPlacement, residentCells: Iterable<CollisionCell>, admittedTileIds: ReadonlySet<string>,
  windowColumn: number, windowRow: number): boolean {
  const vertexTile = terrainWindowVertexTile(placement, windowColumn, windowRow);
  if (vertexTile === null || !admittedTileIds.has(vertexTile.tileId)) return false;
  for (const cell of residentCells) {
    if (cell.tileId === vertexTile.tileId && cell.terrain !== null && coversVertex(cell.terrain, vertexTile.tileColumn, vertexTile.tileRow)) return true;
  }
  return false;
}

export function createTerrainWindowVertices(placement: TerrainWindowPlacement, residentCells: readonly CollisionCell[]): TerrainWindowVertices {
  const mainFrame = terrainFrame(placement.mainTerrain);
  const frame: TerrainFrame = { origin: { x: mainFrame.origin.x - placement.originMainColumn, y: mainFrame.origin.y - placement.originMainRow, z: mainFrame.origin.z },
    scale: mainFrame.scale };
  const { heightmapWidth, heightmapHeight } = placement.mainTerrain;
  const cellsByTileId = new Map<string, TerrainCell[]>();
  for (const cell of residentCells) {
    if (cell.terrain === null) continue;
    const cellFrame = cachedTerrainFrame(cell.terrain);
    const tileCells = cellsByTileId.get(cell.tileId) ?? [];
    tileCells.push({ cellId: cell.cellId, terrain: cell.terrain, frame: cellFrame });
    cellsByTileId.set(cell.tileId, tileCells);
  }
  const grid: TerrainQuadGrid = { quadColumns: heightmapWidth - 1, quadRows: heightmapHeight - 1 };
  const windowLocalVertex = (cell: TerrainCell, tileLocal: Vector3): Vector3 => sameTerrainFrame(cell.frame, mainFrame)
    ? { x: tileLocal.x - placement.originMainColumn, y: tileLocal.y - placement.originMainRow, z: tileLocal.z }
    : terrainWorldToLocal(frame, terrainLocalToWorld(cell.frame, tileLocal));
  const vertexAt = (windowColumn: number, windowRow: number): Vector3 | null => {
    const vertexTile = terrainWindowVertexTile(placement, windowColumn, windowRow);
    if (vertexTile === null) return null;
    const { tileId, tileColumn, tileRow } = vertexTile;
    const cell = cellsByTileId.get(tileId)?.find(candidate => coversVertex(candidate.terrain, tileColumn, tileRow));
    if (cell === undefined) return null;
    const { terrain } = cell;
    return windowLocalVertex(cell, { x: tileColumn, y: tileRow, z: terrain.heights[(tileRow - terrain.firstRow) * terrain.columns + tileColumn - terrain.firstColumn]! });
  };
  const quadsByWindowIndex = new Map<number, TerrainWindowQuad | null>();
  const buildQuad = (windowColumn: number, windowRow: number): TerrainWindowQuad | null => {
    const vertexTile = terrainWindowVertexTile(placement, windowColumn, windowRow);
    if (vertexTile === null) return null;
    const { tileId, tileColumn, tileRow } = vertexTile;
    const cell = cellsByTileId.get(tileId)?.find(candidate => ownsQuad(candidate.terrain, tileColumn, tileRow));
    const bits = cell === undefined ? null : ownedQuadBits(cell.terrain, tileColumn, tileRow);
    const corner00 = vertexAt(windowColumn, windowRow), corner10 = vertexAt(windowColumn + 1, windowRow);
    const corner01 = vertexAt(windowColumn, windowRow + 1), corner11 = vertexAt(windowColumn + 1, windowRow + 1);
    if (cell === undefined || bits === null || corner00 === null || corner10 === null || corner01 === null || corner11 === null) return null;
    const triangles = terrainQuadTriangles({ corner00, corner10, corner01, corner11 }, frame, bits.visible, bits.edgeTurned);
    return { tileId, cellId: cell.cellId, cellQuadIndex: bits.cellQuadIndex, triangles };
  };
  return {
    placement, frame, grid, vertexAt,
    quadAt(windowColumn, windowRow) {
      if (windowColumn < 0 || windowRow < 0 || windowColumn >= grid.quadColumns || windowRow >= grid.quadRows) return null;
      const windowIndex = windowRow * heightmapWidth + windowColumn;
      const cached = quadsByWindowIndex.get(windowIndex);
      if (cached !== undefined) return cached;
      const quad = buildQuad(windowColumn, windowRow);
      quadsByWindowIndex.set(windowIndex, quad);
      return quad;
    },
  };
}
