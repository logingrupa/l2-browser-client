import { describe, expect, it } from "vitest";
import { dotProduct, subtractVectors, type Vector3 } from "../../src/shared/math/vector3";
import type { CollisionCell, CollisionTerrainPlacement } from "../../src/scene/world/movement/core/collisionCell";
import type { CollisionSweep } from "../../src/scene/world/movement/core/collisionTrace";
import { createCollisionWorld, singleTileLevelScope } from "../../src/scene/world/movement/core/collisionWorld";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import { traceTerrainWindow } from "../../src/scene/world/movement/core/terrainWindow";
import { terrainWindowBorderQuadEdgeBitUnservedGap, tileSeamNamedGaps } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import {
  float32SquaredDistanceFromSweepStart, pulledBackTerrainHitLocation, terrainFrame, terrainLocalToWorld, terrainQuadTriangles, terrainTrianglePlaneHit,
} from "../../src/scene/world/movement/core/terrainTrace";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";
import { servedTerrainBorder, servedTerrainBorderCell } from "../fixtures/movement/servedTerrainBorderFixtures";
import {
  sm1FlatHeightSample, sm1GateCases, sm1GateSetupOf, sm1HeightColumns, sm1MainTerrain, sm1Q3ReissueSource, sm1TerrainScale, terrainCellOf, type Sm1GateCase,
} from "../fixtures/movement/sm1TerrainWindowFixtures";
import { sm2Q7BorderQuad, sm2Q7Window } from "../fixtures/movement/sm2SeamFixtures";
import { float32HexWord, sm3SeamPlaneSteps, sm3Source } from "../fixtures/movement/sm3SeamPlaneFixtures";
import { terrainWindowAnchorOfOrigin, terrainWindowAtOrigin } from "../fixtures/movement/terrainWindowAtOrigin";

type PinnedEdgeTurn = 0 | 1;

const rules = committedMovementRules();
const zeroExtent = { x: 0, y: 0, z: 0 };
const q3SeamOrigin = [-16384, 65536] as const;
const q3SeamMains = ["20_20", "19_20"] as const;
const westOwnerColumn = 255, eastNeighbourColumn = 0, borderWindowColumn = 127;
const westCellId = `19_20/column-${westOwnerColumn}`, eastCellId = `20_20/column-${eastNeighbourColumn}`;

const placementOf = (location: CollisionTerrainPlacement["location"]): CollisionTerrainPlacement =>
  ({ location, terrainScale: sm1TerrainScale, heightmapWidth: 256, heightmapHeight: 256 });

const q3ColumnCell = (tileId: string, column: number, location: CollisionTerrainPlacement["location"], samples: readonly number[]) =>
  terrainCellOf(tileId, `column-${column}`, location, { firstColumn: column, firstRow: 0, columns: 1, rows: samples.length }, (_, row) => samples[row]!);

type BorderEdgeTurnList = "lastColumn" | "lastRow";

function withOwnerBorderEdgeTurn(cell: CollisionCell, list: BorderEdgeTurnList, tileIndex: number, edgeTurn: PinnedEdgeTurn): CollisionCell {
  const terrain = cell.terrain!, border = terrain.windowBorderEdgeTurn;
  if (border.status !== "served") throw new Error(`${cell.cellId} serves no border edge bits to flip.`);
  const flipped = Uint8Array.from(border[list]);
  flipped[tileIndex - (list === "lastColumn" ? terrain.firstRow : terrain.firstColumn)] = edgeTurn;
  return { ...cell, terrain: { ...terrain, windowBorderEdgeTurn: { ...border, [list]: flipped } } };
}

const withUnservedBorder = (cell: CollisionCell): CollisionCell => ({ ...cell, terrain: { ...cell.terrain!, windowBorderEdgeTurn: { status: "unserved" } } });

const q3WestCell = (edgeTurnAtRow: { readonly row: number; readonly edgeTurn: PinnedEdgeTurn } | null = null) => {
  const cell = q3ColumnCell("19_20", westOwnerColumn, sm1HeightColumns.west.location, sm1HeightColumns.westColumn255);
  return edgeTurnAtRow === null ? cell : withOwnerBorderEdgeTurn(cell, "lastColumn", edgeTurnAtRow.row, edgeTurnAtRow.edgeTurn);
};
const q3EastCell = () => q3ColumnCell("20_20", eastNeighbourColumn, sm1HeightColumns.east.location, sm1HeightColumns.eastColumn0);

const q3SeamWindow = (mainTileId: string, cells: readonly CollisionCell[] = [q3WestCell(), q3EastCell()]) =>
  terrainWindowAtOrigin(mainTileId, sm1MainTerrain(mainTileId), q3SeamOrigin, cells);

const sampleZ = (location: CollisionTerrainPlacement["location"], sample: number) =>
  terrainLocalToWorld(terrainFrame(placementOf(location)), { x: 0, y: 0, z: sample }).z;

interface Q3SeamRow {
  readonly row: number;
  readonly westSample: number;
  readonly eastSample: number;
  readonly sampleDifference: number;
}

const q3SeamRows: readonly Q3SeamRow[] = [
  { row: sm1HeightColumns.largestDifference.row, westSample: sm1HeightColumns.largestDifference.west, eastSample: sm1HeightColumns.largestDifference.east,
    sampleDifference: sm1HeightColumns.largestDifference.difference },
  { row: sm1HeightColumns.atY81920.row, westSample: sm1HeightColumns.atY81920.west, eastSample: sm1HeightColumns.atY81920.east,
    sampleDifference: sm1HeightColumns.atY81920.difference },
];

const seamWestX = q3SeamOrigin[0] + borderWindowColumn * sm1TerrainScale[0], seamQuadWidth = sm1TerrainScale[0];
const rowY = (row: number) => q3SeamOrigin[1] + row * sm1TerrainScale[1];

function linearFloorZ(seamRow: Q3SeamRow, x: number): number {
  const westZ = sampleZ(sm1HeightColumns.west.location, seamRow.westSample), eastZ = sampleZ(sm1HeightColumns.east.location, seamRow.eastSample);
  return westZ + (x - seamWestX) / seamQuadWidth * (eastZ - westZ);
}

const q7ProbeHorizontalExtent = { x: sm2Q7BorderQuad.probeExtent[0], y: sm2Q7BorderQuad.probeExtent[1], z: 0 };

const float32StepAt = (magnitude: number) => 2 ** (Math.floor(Math.log2(magnitude)) - 23);

function float32PlaneStorageTimeBound(sweep: CollisionSweep, normal: Vector3): number {
  const largestPlaneDistance = Math.max(Math.abs(dotProduct(normal, sweep.start)), Math.abs(dotProduct(normal, sweep.end)));
  return float32StepAt(largestPlaneDistance) / Math.abs(dotProduct(normal, subtractVectors(sweep.start, sweep.end))) + float32StepAt(1);
}

function linearFloorTime(seamRow: Q3SeamRow, sweep: CollisionSweep): number {
  const westZ = linearFloorZ(seamRow, seamWestX), slope = (linearFloorZ(seamRow, seamWestX + seamQuadWidth) - westZ) / seamQuadWidth;
  const startGap = sweep.start.z - (westZ + slope * (sweep.start.x - seamWestX));
  const gapChange = (sweep.end.z - sweep.start.z) - slope * (sweep.end.x - sweep.start.x);
  return -startGap / gapChange;
}

function rowEdgeSweeps(seamRow: Q3SeamRow, extent: Vector3): readonly CollisionSweep[] {
  const floorAtMiddle = linearFloorZ(seamRow, seamWestX + seamQuadWidth / 2), y = rowY(seamRow.row);
  const eastward: CollisionSweep = { start: { x: seamWestX + 8, y, z: floorAtMiddle + 150 }, end: { x: seamWestX + 120, y, z: floorAtMiddle - 150 }, extent };
  const westward: CollisionSweep = { start: { ...eastward.end, z: floorAtMiddle + 150 }, end: { ...eastward.start, z: floorAtMiddle - 150 }, extent };
  return [eastward, westward];
}

const rowEdgeTrace = (seamRow: Q3SeamRow, mainTileId: string, edgeTurn: PinnedEdgeTurn, sweep: CollisionSweep) =>
  traceTerrainWindow(q3SeamWindow(mainTileId, [q3WestCell({ row: seamRow.row, edgeTurn }), q3EastCell()]), sweep, rules);

describe("terrain window border quad from each tile's own TERR (plan 25 Step 2, q3)", () => {
  it(`samples 19_20 column 255 and 20_20 column 0 in their own 32767 frames, Y 81920 within ${sm1Q3ReissueSource.vertexHeightTolerance} of q3`, () => {
    const window = q3SeamWindow("20_20"), { atY81920 } = sm1HeightColumns;
    for (const seamRow of q3SeamRows) {
      const westVertex = terrainLocalToWorld(window.frame, window.vertexAt(borderWindowColumn, seamRow.row)!);
      const eastVertex = terrainLocalToWorld(window.frame, window.vertexAt(borderWindowColumn + 1, seamRow.row)!);
      expect([westVertex.x, westVertex.y, eastVertex.x, eastVertex.y]).toEqual([seamWestX, rowY(seamRow.row), seamWestX + seamQuadWidth, rowY(seamRow.row)]);
      expect(westVertex.z - eastVertex.z).toBeCloseTo(seamRow.sampleDifference, 6);
    }
    const westVertex = terrainLocalToWorld(window.frame, window.vertexAt(borderWindowColumn, atY81920.row)!);
    const eastVertex = terrainLocalToWorld(window.frame, window.vertexAt(borderWindowColumn + 1, atY81920.row)!);
    expect(westVertex.y).toBe(81920);
    expect(Math.abs(westVertex.z - atY81920.westZ)).toBeLessThanOrEqual(sm1Q3ReissueSource.vertexHeightTolerance);
    expect(Math.abs(eastVertex.z - atY81920.eastZ)).toBeLessThanOrEqual(sm1Q3ReissueSource.vertexHeightTolerance);
  });

  it.each(q3SeamRows)("builds the row $row border quad from the 19_20 owner with its row edge running from sample $westSample to $eastSample", seamRow => {
    const westZ = sampleZ(sm1HeightColumns.west.location, seamRow.westSample), eastZ = sampleZ(sm1HeightColumns.east.location, seamRow.eastSample);
    for (const mainTileId of q3SeamMains) for (const edgeTurn of [0, 1] as const) {
      const window = q3SeamWindow(mainTileId, [q3WestCell({ row: seamRow.row, edgeTurn }), q3EastCell()]);
      const quad = window.quadAt(borderWindowColumn, seamRow.row);
      expect(quad, `${mainTileId} edge bit ${edgeTurn}`).toMatchObject({ tileId: "19_20", cellId: westCellId });
      const rowEdgeTriangle = quad!.triangles.find(triangle => triangle.vertices.some(vertex => vertex.x === borderWindowColumn && vertex.y === seamRow.row)
        && triangle.vertices.some(vertex => vertex.x === borderWindowColumn + 1 && vertex.y === seamRow.row));
      expect(rowEdgeTriangle, `${mainTileId} edge bit ${edgeTurn}`).toBeDefined();
      const rowEdgeWorldZ = (column: number) => terrainLocalToWorld(window.frame, rowEdgeTriangle!.vertices.find(vertex => vertex.x === column && vertex.y === seamRow.row)!).z;
      expect(rowEdgeWorldZ(borderWindowColumn)).toBeCloseTo(westZ, 6);
      expect(rowEdgeWorldZ(borderWindowColumn + 1)).toBeCloseTo(eastZ, 6);
    }
  });

  it.each(q3SeamRows)("hits the row $row floor eastward and westward with the q7 probe's horizontal extent within SM-3's float32 plane storage of one time, with main 20_20 and main 19_20, whatever the owner's edge bit", seamRow => {
    for (const sweep of rowEdgeSweeps(seamRow, q7ProbeHorizontalExtent)) for (const mainTileId of q3SeamMains) for (const edgeTurn of [0, 1] as const) {
      const hit = rowEdgeTrace(seamRow, mainTileId, edgeTurn, sweep);
      expect(hit, `${mainTileId} edge bit ${edgeTurn}`).not.toBeNull();
      expect(Math.abs(hit!.time - linearFloorTime(seamRow, sweep))).toBeLessThanOrEqual(float32PlaneStorageTimeBound(sweep, hit!.normal));
    }
  });

  it.each(q3SeamRows)("misses the zero-extent row $row ray along the row edge on edge bit 0 and hits it on edge bit 1, open as terrain-trace-native-rounding-non-vertical-unverified until a native capture", seamRow => {
    for (const sweep of rowEdgeSweeps(seamRow, zeroExtent)) for (const mainTileId of q3SeamMains) {
      expect(rowEdgeTrace(seamRow, mainTileId, 0, sweep), `${mainTileId} edge bit 0`).toBeNull();
      const edgeTurnOneHit = rowEdgeTrace(seamRow, mainTileId, 1, sweep);
      expect(edgeTurnOneHit, `${mainTileId} edge bit 1`).not.toBeNull();
      expect(Math.abs(edgeTurnOneHit!.time - linearFloorTime(seamRow, sweep))).toBeLessThanOrEqual(float32PlaneStorageTimeBound(sweep, edgeTurnOneHit!.normal));
    }
    expect(tileSeamNamedGaps).toContain("terrain-trace-native-rounding-non-vertical-unverified");
  });
});

describe("terrain window border quad bits from the owner at its own index (SM-2 R7, q7)", () => {
  const { window: borderWindowQuad, ownerTileId, ownerQuad, world, corners, probeExtent } = sm2Q7BorderQuad;
  const mainTileId = sm2Q7Window.mainTileId, mainTerrain = sm1MainTerrain(mainTileId);
  const levelCells = [
    { cellId: westCellId, tileId: ownerTileId, ownership: { minimumX: -8192, minimumY: 81920, maximumX: 0, maximumY: 90112 } },
    { cellId: eastCellId, tileId: mainTileId, ownership: { minimumX: 0, minimumY: 81920, maximumX: 8192, maximumY: 90112 } },
  ];

  function borderWorld(cells: readonly CollisionCell[]) {
    const collisionWorld = createCollisionWorld();
    for (const { cellId, ownership } of levelCells) collisionWorld.requireCell(cellId, ownership);
    for (const cell of cells) collisionWorld.addCell(cell.cellId, cell);
    collisionWorld.setLevelScope({ ...singleTileLevelScope(mainTileId, mainTerrain, terrainWindowAnchorOfOrigin(mainTerrain, sm2Q7Window.origin), levelCells),
      attachedTileIds: [ownerTileId] });
    return collisionWorld;
  }

  const probeBorderQuad = (cells: readonly CollisionCell[]) => singleLineCheck(borderWorld(cells), {
    start: { x: world[0], y: world[1], z: -3500 }, end: { x: world[0], y: world[1], z: -3800 }, extent: { x: probeExtent[0], y: probeExtent[1], z: probeExtent[2] },
  }, rules);

  it("holds q7's border quad corners at the q3 samples of 19_20 column 255 and 20_20 column 0", () => {
    const window = q3SeamWindow(mainTileId);
    const windowCorners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([columnStep, rowStep]) =>
      terrainLocalToWorld(window.frame, window.vertexAt(borderWindowQuad[0] + columnStep!, borderWindowQuad[1] + rowStep!)!));
    windowCorners.forEach((corner, index) => {
      expect([corner.x, corner.y]).toEqual([corners[index]![0], corners[index]![1]]);
      expect(corner.z).toBeCloseTo(corners[index]![2], 3);
    });
  });

  it("collides on the (127, 129) border quad at Y 82100 with 19_20's edge bit 0 at (255, 129), visible by PostLoad, at the client's Z -3579.16", () => {
    expect(ownerQuad).toEqual([westOwnerColumn, borderWindowQuad[1]]);
    const hit = probeBorderQuad([q3WestCell({ row: ownerQuad[1], edgeTurn: sm2Q7BorderQuad.ownerAuthoredEdgeTurnAtOwnIndex }), q3EastCell()]);
    expect(hit).toMatchObject({ source: "terrain-heightmap", primitive: { kind: "terrain", tileId: ownerTileId, cellId: westCellId } });
    expect(hit!.location.z).toBeCloseTo(sm2Q7BorderQuad.hitZAsIs, 2);
  });

  it("collides at the client's flipped Z -3579.04 when the owner's edge bit is 1", () => {
    const hit = probeBorderQuad([q3WestCell({ row: ownerQuad[1], edgeTurn: 1 }), q3EastCell()]);
    expect(hit!.location.z).toBeCloseTo(sm2Q7BorderQuad.hitZWithWindowEdgeTurnFlipped, 2);
  });

  it("names no static border gap and no per-cell gap while the owner serves its border edge bits", () => {
    const gaps = borderWorld([q3WestCell(), q3EastCell()]).inspection().gaps;
    expect(tileSeamNamedGaps).not.toContain(terrainWindowBorderQuadEdgeBitUnservedGap);
    expect(gaps).toEqual([...tileSeamNamedGaps]);
  });

  it("leaves the border quad absent when the 20_20 neighbour cell is missing", () => {
    expect(q3SeamWindow(mainTileId, [q3WestCell()]).quadAt(borderWindowQuad[0], borderWindowQuad[1])).toBeNull();
    expect(probeBorderQuad([q3WestCell()])).toBeNull();
  });

  it("leaves the border quad absent and names the owner cell while its border edge bits are unserved", () => {
    expect(q3SeamWindow(mainTileId, [withUnservedBorder(q3WestCell()), q3EastCell()]).quadAt(borderWindowQuad[0], borderWindowQuad[1])).toBeNull();
    const collisionWorld = borderWorld([withUnservedBorder(q3WestCell()), q3EastCell()]);
    expect(singleLineCheck(collisionWorld, { start: { x: world[0], y: world[1], z: -3500 }, end: { x: world[0], y: world[1], z: -3800 }, extent: zeroExtent }, rules))
      .toBeNull();
    expect(collisionWorld.inspection().gaps).toEqual([...tileSeamNamedGaps, `${terrainWindowBorderQuadEdgeBitUnservedGap}:${westCellId}`]);
  });

  it("keeps an unserved owner's interior quads, which read the owner's TERR bits", () => {
    const interiorCell = withUnservedBorder(terrainCellOf(ownerTileId, "chunk-3-2", sm1HeightColumns.west.location,
      { firstColumn: 254, firstRow: borderWindowQuad[1], columns: 2, rows: 2 }, (column, row) => column === westOwnerColumn ? sm1HeightColumns.westColumn255[row]! : sm1FlatHeightSample));
    const window = q3SeamWindow(mainTileId, [interiorCell, q3EastCell()]);
    expect(window.quadAt(borderWindowQuad[0] - 1, borderWindowQuad[1])).toMatchObject({ tileId: ownerTileId, cellId: `${ownerTileId}/chunk-3-2`, cellQuadIndex: 0 });
    expect(window.quadAt(borderWindowQuad[0], borderWindowQuad[1])).toBeNull();
  });
});

const gateCase = (file: string, line: number): Sm1GateCase => {
  const row = sm1GateCases.cases.find(candidate => candidate.file === file && candidate.line === line);
  if (row === undefined) throw new Error(`sm1-gate-cases.json holds no ${file} line ${line}.`);
  return row;
};

function gateSetupWorld(file: string, cells: readonly CollisionCell[]) {
  const setup = sm1GateSetupOf(file), mainTerrain = placementOf(setup.location);
  const collisionWorld = createCollisionWorld();
  const levelCells = cells.map(cell => ({ cellId: cell.cellId, tileId: cell.tileId, ownership: null }));
  for (const cell of cells) { collisionWorld.requireCell(cell.cellId, null); collisionWorld.addCell(cell.cellId, cell); }
  collisionWorld.setLevelScope({ ...singleTileLevelScope(setup.mainTileId, mainTerrain, terrainWindowAnchorOfOrigin(mainTerrain, [setup.toLocal[0]!, setup.toLocal[1]!]), levelCells),
    attachedTileIds: [...new Set(cells.map(cell => cell.tileId))].filter(tileId => tileId !== setup.mainTileId) });
  return collisionWorld;
}

const gateCaseQuery = (row: Sm1GateCase) => ({
  start: { x: row.start[0], y: row.start[1], z: row.start[2] }, end: { x: row.end[0], y: row.end[1], z: row.end[2] },
  extent: { x: row.extent[0], y: row.extent[1], z: row.extent[2] },
});

const nativeTimeDigits = 7;

describe("terrain window border and corner quads on the served TERR of 15_20, 16_20, 15_21 and 16_21 (g15 lines 26-28)", () => {
  const servedCells = () => ([["15_20", "chunk-3-3"], ["16_20", "chunk-0-3"], ["15_21", "chunk-3-0"], ["16_21", "chunk-0-0"]] as const)
    .map(([tileId, chunkId]) => servedTerrainBorderCell(tileId, chunkId));
  const g15Setup = sm1GateSetupOf("sm1-g15.jsonl"), g15MainTerrain = placementOf(g15Setup.location);
  const g15Origin = [g15Setup.toLocal[0]!, g15Setup.toLocal[1]!] as const;
  const cornerWindowColumn = 191, cornerWindowRow = 191, ownerLastTileIndex = 255, rowBorderOwnerColumn = 254;

  const servedCellsWithOwnerLastRowEdgeTurn = (tileColumn: number, edgeTurn: PinnedEdgeTurn) =>
    servedCells().map(cell => cell.tileId === "15_20" ? withOwnerBorderEdgeTurn(cell, "lastRow", tileColumn, edgeTurn) : cell);
  const g15Window = (cells: readonly CollisionCell[]) => terrainWindowAtOrigin(g15Setup.mainTileId, g15MainTerrain, g15Origin, cells);

  it("pins collision_step.py:8 cells with their payload sha256 from the integration store", () => {
    expect(servedTerrainBorder.catalogSha256).toMatch(/^[0-9a-f]{64}$/);
    for (const cell of servedTerrainBorder.cells) {
      expect(cell.converterVersion).toBe("collision_step.py:8");
      expect(cell.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(cell.payload).toBe(cell.collisionAsset.replace(/asset\.json$/, "payload.bin"));
    }
  });

  it.each(sm3SeamPlaneSteps)(`g15 line $g15Line hits 15_20's border quad bit for bit with the client's float32 plane steps (${sm3Source.batchManifest}, ${sm3Source.answer})`, steps => {
    const row = gateCase("sm1-g15.jsonl", steps.g15Line), sweep = gateCaseQuery(row);
    expect(row).toMatchObject({ check: "full-trace", ret: 0, start: steps.start, end: steps.end, extent: steps.extent });
    expect(float32HexWord(row.time)).toBe(steps.timeAfterPullback);
    const hitTriangle = g15Window(servedCells()).quadAt(steps.windowQuad[0], steps.windowQuad[1])!.triangles[0];
    expect(hitTriangle.worldVertices.map(vertex => [vertex.x, vertex.y, vertex.z].map(float32HexWord))).toEqual(steps.hitTriangleWorldVertices);
    const planeHit = terrainTrianglePlaneHit(hitTriangle, sweep, rules)!;
    const hit = singleLineCheck(gateSetupWorld(row.file, servedCells()), sweep, rules);
    expect(hit).toMatchObject({ source: "terrain-heightmap", primitive: { kind: "terrain", tileId: "15_20", cellId: "15_20/chunk-3-3" } });
    const portWords: Record<keyof typeof sm3Source.stepAddresses, string | readonly string[]> = {
      normal: [planeHit.normal.x, planeHit.normal.y, planeHit.normal.z].map(float32HexWord), planeDistance: float32HexWord(planeHit.planeDistance),
      endAlongNormal: float32HexWord(planeHit.endAlongNormal), lineAlongNormal: float32HexWord(planeHit.lineAlongNormal),
      timeFromEnd: float32HexWord(planeHit.timeFromEnd), planePointZ: float32HexWord(planeHit.planePoint.z), timeBeforePullback: float32HexWord(planeHit.time),
      timeAfterPullback: float32HexWord(hit!.time), hitZ: float32HexWord(hit!.location.z),
    };
    for (const [step, address] of Object.entries(sm3Source.stepAddresses) as [keyof typeof sm3Source.stepAddresses, string][]) {
      expect(portWords[step], `${step} at ${address}`).toEqual(steps[step]);
    }
    expect([hit!.normal.x, hit!.normal.y, hit!.normal.z].map(float32HexWord)).toEqual(steps.normal);
    expect(float32HexWord(hit!.time)).not.toBe(steps.exactPlaneTimeOfEarlierPort);
  });

  it.each(sm3SeamPlaneSteps)("g15 line $g15Line runs the second triangle in the client's operand order and rejects it as the capture does", steps => {
    const row = gateCase("sm1-g15.jsonl", steps.g15Line), sweep = gateCaseQuery(row), expected = steps.secondTriangle;
    const [firstTriangle, secondTriangle] = g15Window(servedCells()).quadAt(steps.windowQuad[0], steps.windowQuad[1])!.triangles;
    const raisedWords = (vertex: Vector3) => [vertex.x, vertex.y, Math.fround(vertex.z + sweep.extent.z)].map(float32HexWord);
    expect(secondTriangle.worldVertices.map(raisedWords), sm3Source.secondTriangleStepAddresses.raisedCrossVertices).toEqual(expected.raisedCrossVertices);
    const secondPlaneHit = terrainTrianglePlaneHit(secondTriangle, sweep, rules);
    if (expected.outcome === "skipped-by-motion-epsilon") {
      expect(secondPlaneHit, sm3Source.secondTriangleStepAddresses.motionEpsilonSkip).toBeNull();
      return;
    }
    expect(raisedWords(secondTriangle.worldPlaneAnchor), sm3Source.secondTriangleStepAddresses.raisedPlaneAnchor).toEqual(expected.raisedPlaneAnchor);
    expect([secondPlaneHit!.normal.x, secondPlaneHit!.normal.y, secondPlaneHit!.normal.z].map(float32HexWord)).toEqual(expected.normal);
    expect(float32HexWord(secondPlaneHit!.planeDistance), sm3Source.secondTriangleStepAddresses.planeDistance).toBe(expected.planeDistance);
    expect(float32HexWord(secondPlaneHit!.planePoint.z)).toBe(expected.planePointZ);
    const firstHitLocation = pulledBackTerrainHitLocation(terrainTrianglePlaneHit(firstTriangle, sweep, rules)!, sweep, rules);
    expect([float32SquaredDistanceFromSweepStart(secondPlaneHit!.planePoint, sweep), float32SquaredDistanceFromSweepStart(firstHitLocation, sweep)]
      .map(float32HexWord), sm3Source.secondTriangleStepAddresses.squaredDistances).toEqual([expected.squaredDistanceOfPlanePoint, expected.squaredDistanceOfFirstHit]);
  });

  it("retires terrain-window-seam-cliff-time and names the SM-3 envelope, edgeTurn 0 vertical traces, in the inspection gaps", () => {
    const gaps = gateSetupWorld("sm1-g15.jsonl", servedCells()).inspection().gaps;
    expect(gaps).not.toContain("terrain-window-seam-cliff-time");
    expect(gaps).toEqual(expect.arrayContaining(["terrain-trace-native-rounding-edge-turn-one-unverified", "terrain-trace-native-rounding-non-vertical-unverified",
      "terrain-trace-second-triangle-accept-path-unverified"]));
  });

  it("g15 line 27 misses: the 15_20 row 255 border quad reaches 15_21 row 0 at Y 65536", () => {
    const row = gateCase("sm1-g15.jsonl", 27);
    expect(row).toMatchObject({ check: "full-trace", ret: 1 });
    const window = g15Window(servedCells());
    expect(window.quadAt(cornerWindowColumn - 1, cornerWindowRow)).toMatchObject({ tileId: "15_20" });
    expect(terrainLocalToWorld(window.frame, window.vertexAt(cornerWindowColumn - 1, cornerWindowRow + 1)!).y).toBe(65536);
    expect(singleLineCheck(gateSetupWorld(row.file, servedCells()), gateCaseQuery(row), rules)).toBeNull();
  });

  it("builds the (254, 255) row 255 border quad on the 15_20 last row's column 254 entry, indexed after the interior and last-column bits", () => {
    const rowBorderWindowColumn = cornerWindowColumn - 1, window = g15Window(servedCells());
    const corners = {
      corner00: window.vertexAt(rowBorderWindowColumn, cornerWindowRow)!, corner10: window.vertexAt(rowBorderWindowColumn + 1, cornerWindowRow)!,
      corner01: window.vertexAt(rowBorderWindowColumn, cornerWindowRow + 1)!, corner11: window.vertexAt(rowBorderWindowColumn + 1, cornerWindowRow + 1)!,
    };
    const ownerTerrain = servedTerrainBorderCell("15_20", "chunk-3-3").terrain!, ownerBorder = ownerTerrain.windowBorderEdgeTurn;
    if (ownerBorder.status !== "served") throw new Error("15_20/chunk-3-3 serves no border edge bits.");
    expect(rowBorderOwnerColumn - ownerTerrain.firstColumn).not.toBe(ownerLastTileIndex - ownerTerrain.firstRow);
    const rowBorderQuad = (edgeTurn: PinnedEdgeTurn) =>
      g15Window(servedCellsWithOwnerLastRowEdgeTurn(rowBorderOwnerColumn, edgeTurn)).quadAt(rowBorderWindowColumn, cornerWindowRow)!;
    expect(rowBorderQuad(0)).toMatchObject({ tileId: "15_20", cellId: "15_20/chunk-3-3",
      cellQuadIndex: ownerTerrain.edgeTurn.length + ownerBorder.lastColumn.length + rowBorderOwnerColumn - ownerTerrain.firstColumn });
    expect(rowBorderQuad(0).triangles).toEqual(terrainQuadTriangles(corners, window.frame, true, false));
    expect(rowBorderQuad(1).triangles).toEqual(terrainQuadTriangles(corners, window.frame, true, true));
    expect(rowBorderQuad(1).triangles).not.toEqual(rowBorderQuad(0).triangles);
  });

  it("builds the corner quad (255, 255) only from all four cells, with its edge bit at the 15_20 last row's last entry", () => {
    expect(g15Window(servedCells()).quadAt(cornerWindowColumn, cornerWindowRow)).toMatchObject({ tileId: "15_20", cellId: "15_20/chunk-3-3", cellQuadIndex: 3 });
    for (const missingTileId of ["16_20", "15_21", "16_21"]) {
      const cells = servedCells().filter(cell => cell.tileId !== missingTileId);
      expect(g15Window(cells).quadAt(cornerWindowColumn, cornerWindowRow), missingTileId).toBeNull();
    }
    const row = gateCase("sm1-g15.jsonl", 28);
    expect(singleLineCheck(gateSetupWorld(row.file, servedCellsWithOwnerLastRowEdgeTurn(ownerLastTileIndex, 1)), gateCaseQuery(row), rules)).toBeNull();
  });
});

describe("terrain window rows on the served 20_21 TERR (g20 lines 17-18)", () => {
  it.each([17, 18])("g20 line %i hits a 20_21 quad at the client's time", line => {
    const row = gateCase("sm1-g20.jsonl", line);
    expect(row.ret).toBe(0);
    const hit = singleLineCheck(gateSetupWorld(row.file, [servedTerrainBorderCell("20_21", "chunk-1-0")]), gateCaseQuery(row), rules);
    expect(hit).toMatchObject({ source: "terrain-heightmap", primitive: { kind: "terrain", tileId: "20_21" } });
    expect(hit!.time).toBeCloseTo(row.time, nativeTimeDigits);
  });
});
