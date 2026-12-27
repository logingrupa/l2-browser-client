import { readFileSync } from "node:fs";
import type { CollisionCell, CollisionSourceVector } from "../../../src/scene/world/movement/core/collisionCell";
import type { ChunkOwnershipRectangle } from "../../../src/scene/world/movement/core/collisionCellOwnership";
import { windowBorderEdgeTurnBitCounts } from "../../../src/scene/world/movement/core/decodeNativeTileCollision";

type PinnedBit = 0 | 1;

interface ServedTerrainBorderCellRecord {
  readonly tileId: string;
  readonly chunkId: string;
  readonly collisionAsset: string;
  readonly payload: string;
  readonly payloadSha256: string;
  readonly converterVersion: string;
  readonly location: CollisionSourceVector;
  readonly terrainScale: CollisionSourceVector;
  readonly heightmapSize: readonly [number, number];
  readonly vertexRectangle: readonly [number, number, number, number];
  readonly vertices: readonly (readonly [number, number, number])[];
  readonly quads: readonly (readonly [number, number, PinnedBit, PinnedBit])[];
  readonly lastColumnEdgeTurn: readonly (readonly [number, PinnedBit])[];
  readonly lastRowEdgeTurn: readonly (readonly [number, PinnedBit])[];
  readonly ownership?: ChunkOwnershipRectangle;
}

interface ServedTerrainBorderDocument {
  readonly storeRoot: string;
  readonly catalogSha256: string;
  readonly cells: readonly ServedTerrainBorderCellRecord[];
}

export const servedTerrainBorder = JSON.parse(readFileSync(new URL("./served-terrain-border-vertices.json", import.meta.url), "utf8")) as ServedTerrainBorderDocument;

function servedCellRecord(tileId: string, chunkId: string): ServedTerrainBorderCellRecord {
  const record = servedTerrainBorder.cells.find(candidate => candidate.tileId === tileId && candidate.chunkId === chunkId);
  if (record === undefined) throw new Error(`served-terrain-border-vertices.json holds no ${tileId} ${chunkId} cell.`);
  return record;
}

function pinnedAt<Entry extends readonly [number, number, ...number[]]>(entries: readonly Entry[], column: number, row: number, owner: string): Entry {
  const entry = entries.find(([entryColumn, entryRow]) => entryColumn === column && entryRow === row);
  if (entry === undefined) throw new Error(`${owner} pins nothing at ${column}, ${row}.`);
  return entry;
}

function pinnedBorderBit(entries: readonly (readonly [number, PinnedBit])[], tileIndex: number, owner: string): PinnedBit {
  const entry = entries.find(([entryIndex]) => entryIndex === tileIndex);
  if (entry === undefined) throw new Error(`${owner} pins no border edge bit at ${tileIndex}.`);
  return entry[1];
}

export function servedTerrainBorderOwnership(tileId: string, chunkId: string): ChunkOwnershipRectangle {
  const { ownership } = servedCellRecord(tileId, chunkId);
  if (ownership === undefined) throw new Error(`served-terrain-border-vertices.json pins no ownership for ${tileId} ${chunkId}.`);
  return ownership;
}

export function servedTerrainBorderCell(tileId: string, chunkId: string): CollisionCell {
  const record = servedCellRecord(tileId, chunkId), owner = `served ${tileId} ${record.chunkId}`;
  const pinnedColumns = record.vertices.map(([column]) => column), pinnedRows = record.vertices.map(([, row]) => row);
  const firstColumn = Math.min(...pinnedColumns), firstRow = Math.min(...pinnedRows);
  const columns = Math.max(...pinnedColumns) - firstColumn + 1, rows = Math.max(...pinnedRows) - firstRow + 1;
  const heights = Uint32Array.from({ length: columns * rows }, (_, index) =>
    pinnedAt(record.vertices, firstColumn + index % columns, firstRow + Math.floor(index / columns), owner)[2]);
  const quadColumns = Math.max(columns - 1, 0), quadCount = quadColumns * Math.max(rows - 1, 0);
  const quads = Array.from({ length: quadCount }, (_, index) =>
    pinnedAt(record.quads, firstColumn + index % quadColumns, firstRow + Math.floor(index / quadColumns), owner));
  const [heightmapWidth, heightmapHeight] = record.heightmapSize;
  const rectangle = { heightmapWidth, heightmapHeight, firstColumn, firstRow, columns, rows };
  const { lastColumnBitCount, lastRowBitCount } = windowBorderEdgeTurnBitCounts(rectangle);
  return {
    cellId: `${tileId}/${record.chunkId}`, tileId, staticMeshes: [], placements: [], movers: [],
    terrain: {
      location: record.location, terrainScale: record.terrainScale, ...rectangle, heights,
      quadVisibility: Uint8Array.from(quads, quad => quad[2]), edgeTurn: Uint8Array.from(quads, quad => quad[3]),
      windowBorderEdgeTurn: { status: "served",
        lastColumn: Uint8Array.from({ length: lastColumnBitCount }, (_, index) => pinnedBorderBit(record.lastColumnEdgeTurn, firstRow + index, owner)),
        lastRow: Uint8Array.from({ length: lastRowBitCount }, (_, index) => pinnedBorderBit(record.lastRowEdgeTurn, firstColumn + index, owner)) },
    },
  };
}
