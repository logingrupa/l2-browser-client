import { HOURLY_LIGHTING_CONSTANTS } from "./hourlyLightingEngineConstants";

export interface TerrainSectorVertex {
  readonly sectorIndex: number;
  readonly vertexIndex: number;
}

const { terrainSectorQuads, terrainSectorsPerAxis } = HOURLY_LIGHTING_CONSTANTS;
const sectorQuads = terrainSectorQuads.value, sectorsPerAxis = terrainSectorsPerAxis.value;

export const terrainSectorVerticesPerAxis = sectorQuads + 1;
export const terrainSectorVertexCount = terrainSectorVerticesPerAxis * terrainSectorVerticesPerAxis;
export const terrainSectorCount = sectorsPerAxis * sectorsPerAxis;
const terrainEdgeSectorOffset = (sectorsPerAxis - 1) * sectorQuads;
export const terrainSectorGridQuads = sectorsPerAxis * sectorQuads;

export function terrainSectorOffsetIsValid(offset: number): boolean {
  return Number.isSafeInteger(offset) && offset >= 0 && offset <= terrainEdgeSectorOffset && offset % sectorQuads === 0;
}

export function terrainSectorIndexOfOffset(offsetX: number, offsetY: number): number {
  if (!terrainSectorOffsetIsValid(offsetX) || !terrainSectorOffsetIsValid(offsetY)) {
    throw new RangeError(`Terrain sector offset (${offsetX}, ${offsetY}) is not a multiple of ${sectorQuads} in 0..${terrainEdgeSectorOffset}.`);
  }
  return (offsetY / sectorQuads) * sectorsPerAxis + offsetX / sectorQuads;
}

export function terrainSectorOffsetOf(sectorIndex: number): readonly [x: number, y: number] {
  return [(sectorIndex % sectorsPerAxis) * sectorQuads, Math.floor(sectorIndex / sectorsPerAxis) * sectorQuads];
}

export function terrainSectorIsEdge(offsetX: number, offsetY: number): boolean {
  return offsetX === terrainEdgeSectorOffset || offsetY === terrainEdgeSectorOffset;
}

function terrainSectorVertexIndex(localColumn: number, localRow: number): number {
  return localRow * terrainSectorVerticesPerAxis + localColumn;
}

function terrainSectorOfQuad(quadColumn: number, quadRow: number): number {
  if (!Number.isSafeInteger(quadColumn) || !Number.isSafeInteger(quadRow) || quadColumn < 0 || quadRow < 0
    || quadColumn >= terrainSectorGridQuads || quadRow >= terrainSectorGridQuads) {
    throw new RangeError(`Terrain quad (${quadColumn}, ${quadRow}) is outside the ${terrainSectorGridQuads} x ${terrainSectorGridQuads} sector grid.`);
  }
  return Math.floor(quadRow / sectorQuads) * sectorsPerAxis + Math.floor(quadColumn / sectorQuads);
}

export function terrainSectorVertexOfQuadCorner(quadColumn: number, quadRow: number, column: number, row: number): TerrainSectorVertex {
  const sectorIndex = terrainSectorOfQuad(quadColumn, quadRow);
  const [offsetX, offsetY] = terrainSectorOffsetOf(sectorIndex);
  return { sectorIndex, vertexIndex: terrainSectorVertexIndex(column - offsetX, row - offsetY) };
}
