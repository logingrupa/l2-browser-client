import type { Vector3 } from "../../../../shared/math/vector3";
import type { CollisionCell, CollisionTerrain } from "./collisionCell";
import { edgeToleranceHorizontalGrowth, type TerrainQuadGrid } from "./terrainSweepQuadWindow";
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
const edgeToleranceGrowthByTerrain = new WeakMap<CollisionTerrain, Map<string, number>>();

function cachedTerrainFrame(terrain: CollisionTerrain): TerrainFrame {
  let frame = frameByTerrain.get(terrain);
  if (frame === undefined) { frame = terrainFrame(terrain); frameByTerrain.set(terrain, frame); }
  return frame;
}

const cellQuadIndexOf = (terrain: CollisionTerrain, columnInCell: number, rowInCell: number) => rowInCell * (terrain.columns - 1) + columnInCell;

function terrainEdgeToleranceGrowth(terrain: CollisionTerrain, scaleRatio: Vector3): number {
  const ratioKey = `${scaleRatio.x},${scaleRatio.y},${scaleRatio.z}`;
  const growthByRatio = edgeToleranceGrowthByTerrain.get(terrain) ?? new Map<string, number>();
  edgeToleranceGrowthByTerrain.set(terrain, growthByRatio);
  const cached = growthByRatio.get(ratioKey);
  if (cached !== undefined) return cached;
  const scaledVertex = (column: number, row: number): Vector3 => ({ x: (terrain.firstColumn + column) * scaleRatio.x,
    y: (terrain.firstRow + row) * scaleRatio.y, z: terrain.heights[row * terrain.columns + column]! * scaleRatio.z });
  let growth = 0;
  for (let row = 0; row + 1 < terrain.rows; row += 1) {
    for (let column = 0; column + 1 < terrain.columns; column += 1) {
      const quadIndex = cellQuadIndexOf(terrain, column, row);
      const triangles = terrainQuadTriangles({ corner00: scaledVertex(column, row), corner10: scaledVertex(column + 1, row),
        corner01: scaledVertex(column, row + 1), corner11: scaledVertex(column + 1, row + 1) }, terrain.quadVisibility[quadIndex] === 1, terrain.edgeTurn[quadIndex] === 1);
      growth = Math.max(growth, edgeToleranceHorizontalGrowth(triangles[0].outwardEdgeNormals), edgeToleranceHorizontalGrowth(triangles[1].outwardEdgeNormals));
    }
  }
  growthByRatio.set(ratioKey, growth);
  return growth;
}

const coversVertex = (terrain: CollisionTerrain, tileColumn: number, tileRow: number) =>
  tileColumn >= terrain.firstColumn && tileColumn < terrain.firstColumn + terrain.columns && tileRow >= terrain.firstRow && tileRow < terrain.firstRow + terrain.rows;

const coversQuad = (terrain: CollisionTerrain, tileColumn: number, tileRow: number) =>
  tileColumn >= terrain.firstColumn && tileColumn < terrain.firstColumn + terrain.columns - 1 && tileRow >= terrain.firstRow && tileRow < terrain.firstRow + terrain.rows - 1;

export function createTerrainWindowVertices(placement: TerrainWindowPlacement, residentCells: readonly CollisionCell[]): TerrainWindowVertices {
  const mainFrame = terrainFrame(placement.mainTerrain);
  const frame: TerrainFrame = { origin: { x: mainFrame.origin.x - placement.originMainColumn, y: mainFrame.origin.y - placement.originMainRow, z: mainFrame.origin.z },
    scale: mainFrame.scale };
  const { heightmapWidth, heightmapHeight } = placement.mainTerrain;
  const cellsByTileId = new Map<string, TerrainCell[]>();
  let edgeToleranceGrowth = 0;
  for (const cell of residentCells) {
    if (cell.terrain === null) continue;
    const cellFrame = cachedTerrainFrame(cell.terrain);
    const scaleRatio = { x: cellFrame.scale.x / mainFrame.scale.x, y: cellFrame.scale.y / mainFrame.scale.y, z: cellFrame.scale.z / mainFrame.scale.z };
    edgeToleranceGrowth = Math.max(edgeToleranceGrowth, terrainEdgeToleranceGrowth(cell.terrain, scaleRatio));
    const tileCells = cellsByTileId.get(cell.tileId) ?? [];
    tileCells.push({ cellId: cell.cellId, terrain: cell.terrain, frame: cellFrame });
    cellsByTileId.set(cell.tileId, tileCells);
  }
  const grid: TerrainQuadGrid = { firstColumn: 0, firstRow: 0, quadColumns: heightmapWidth - 1, quadRows: heightmapHeight - 1, edgeToleranceGrowth };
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
    if (tileColumn === heightmapWidth - 1 || tileRow === heightmapHeight - 1) return null;
    const cell = cellsByTileId.get(tileId)?.find(candidate => coversQuad(candidate.terrain, tileColumn, tileRow));
    const corner00 = vertexAt(windowColumn, windowRow), corner10 = vertexAt(windowColumn + 1, windowRow);
    const corner01 = vertexAt(windowColumn, windowRow + 1), corner11 = vertexAt(windowColumn + 1, windowRow + 1);
    if (cell === undefined || corner00 === null || corner10 === null || corner01 === null || corner11 === null) return null;
    const { terrain } = cell;
    const cellQuadIndex = cellQuadIndexOf(terrain, tileColumn - terrain.firstColumn, tileRow - terrain.firstRow);
    const triangles = terrainQuadTriangles({ corner00, corner10, corner01, corner11 }, terrain.quadVisibility[cellQuadIndex] === 1, terrain.edgeTurn[cellQuadIndex] === 1);
    return { tileId, cellId: cell.cellId, cellQuadIndex, triangles };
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
