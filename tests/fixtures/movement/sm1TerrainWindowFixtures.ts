import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CollisionCell, CollisionSourceVector, CollisionTerrainPlacement } from "../../../src/scene/world/movement/core/collisionCell";
import { windowBorderEdgeTurnBitCounts } from "../../../src/scene/world/movement/core/decodeNativeTileCollision";

type SourcePair = readonly [number, number];
type SourceTriple = readonly [number, number, number];

export interface Sm1GateSetup {
  readonly file: string;
  readonly line: number;
  readonly mainTileId: string;
  readonly HX: number;
  readonly HY: number;
  readonly location: SourceTriple;
  readonly toLocal: readonly number[];
}

export interface Sm1GateCase {
  readonly file: string;
  readonly line: number;
  readonly check: "gate-only" | "full-trace";
  readonly label: string;
  readonly localStart: SourceTriple;
  readonly localEnd: SourceTriple;
  readonly start: SourceTriple;
  readonly end: SourceTriple;
  readonly extent: SourceTriple;
  readonly ret: 0 | 1;
  readonly time: number;
  readonly hit: SourceTriple | null;
}

interface Sm1GateCasesDocument {
  readonly gateSetups: readonly Sm1GateSetup[];
  readonly cases: readonly Sm1GateCase[];
}

export interface Sm1WindowRow {
  readonly file: string;
  readonly line: number;
  readonly label: string;
  readonly mainTileId: string;
  readonly position: SourcePair;
  readonly window: SourcePair;
  readonly anchorSettled: boolean;
}

interface Sm1MainTerrain {
  readonly location: SourceTriple;
  readonly terrainScale: SourceTriple;
  readonly heightmapSize: SourcePair;
}

interface Sm1WindowsDocument {
  readonly mainTerrains: Readonly<Record<string, Sm1MainTerrain>>;
  readonly windows: readonly Sm1WindowRow[];
}

interface Sm1HeightColumns {
  readonly westColumn255: readonly number[];
  readonly eastColumn0: readonly number[];
  readonly west: { readonly location: SourceTriple; readonly scale: SourceTriple };
  readonly east: { readonly location: SourceTriple; readonly scale: SourceTriple };
  readonly largestDifference: { readonly row: number; readonly west: number; readonly east: number; readonly difference: number };
  readonly atY81920: { readonly row: number; readonly west: number; readonly east: number; readonly westZ: number; readonly eastZ: number; readonly difference: number };
}

const fixtureUrl = (fileName: string) => new URL(`./${fileName}`, import.meta.url);
const readFixture = <Document>(fileName: string) => JSON.parse(readFileSync(fixtureUrl(fileName), "utf8")) as Document;

export const sm1Q3ReissueSource = {
  batchManifest: "rea-in/20261227-seam-sm1-q3r manifest 91ecbd56",
  q3HeightsSha256: "bce5c83a53097b379ec7cd1a0ec3681393b15043071df6b558a98dfffa4ded44",
  vertexHeightTolerance: 0.001,
} as const;
export const sm1Q3HeightsSha256 = () => createHash("sha256").update(readFileSync(fileURLToPath(fixtureUrl("sm1-q3-heights.json")))).digest("hex");

export const sm1GateCases = readFixture<Sm1GateCasesDocument>("sm1-gate-cases.json");
export const sm1Windows = readFixture<Sm1WindowsDocument>("sm1-windows.json");
export const sm1HeightColumns = readFixture<Sm1HeightColumns>("sm1-q3-heights.json");

export const sm1FlatHeightSample = 16384;
export const sm1TerrainScale: CollisionSourceVector = [128, 128, 76];
export const sm1TerrainLocation1520: CollisionSourceVector = [-147456, 81920, -160.65130615234375];

export function sm1MainTerrain(mainTileId: string): CollisionTerrainPlacement {
  const terrain = sm1Windows.mainTerrains[mainTileId];
  if (terrain === undefined) throw new Error(`sm1-windows.json holds no main terrain for ${mainTileId}.`);
  return { location: terrain.location, terrainScale: terrain.terrainScale, heightmapWidth: terrain.heightmapSize[0], heightmapHeight: terrain.heightmapSize[1] };
}

export function sm1GateSetupOf(file: string): Sm1GateSetup {
  const setup = sm1GateCases.gateSetups.find(candidate => candidate.file === file);
  if (setup === undefined) throw new Error(`sm1-gate-cases.json holds no gateSetup for ${file}.`);
  return setup;
}

export interface TerrainCellRectangle {
  readonly firstColumn: number;
  readonly firstRow: number;
  readonly columns: number;
  readonly rows: number;
}

export function terrainCellOf(tileId: string, chunkId: string, location: CollisionSourceVector, rectangle: TerrainCellRectangle,
  heightAt: (column: number, row: number) => number): CollisionCell {
  const { firstColumn, firstRow, columns, rows } = rectangle, quadCount = (columns - 1) * (rows - 1);
  const heights = Uint32Array.from({ length: columns * rows }, (_, index) => heightAt(firstColumn + index % columns, firstRow + Math.floor(index / columns)));
  const terrainRectangle = { heightmapWidth: 256, heightmapHeight: 256, firstColumn, firstRow, columns, rows };
  const { lastColumnBitCount, lastRowBitCount } = windowBorderEdgeTurnBitCounts(terrainRectangle);
  return {
    cellId: `${tileId}/${chunkId}`, tileId, staticMeshes: [], placements: [], movers: [],
    terrain: { location, terrainScale: sm1TerrainScale, ...terrainRectangle, heights,
      quadVisibility: new Uint8Array(quadCount).fill(1), edgeTurn: new Uint8Array(quadCount),
      windowBorderEdgeTurn: { status: "served", lastColumn: new Uint8Array(lastColumnBitCount), lastRow: new Uint8Array(lastRowBitCount) } },
  };
}

export const flatSm1Cell = (tileId: string, chunkId: string, rectangle: TerrainCellRectangle) =>
  terrainCellOf(tileId, chunkId, sm1TerrainLocation1520, rectangle, () => sm1FlatHeightSample);
