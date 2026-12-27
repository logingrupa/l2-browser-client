import { describe, expect, it } from "vitest";
import type { CollisionCell, CollisionTerrainPlacement } from "../../src/scene/world/movement/core/collisionCell";
import type { CollisionSweep } from "../../src/scene/world/movement/core/collisionTrace";
import { terrainWindowGatePasses, traceTerrainWindow } from "../../src/scene/world/movement/core/terrainWindow";
import { terrainWindowPlacement } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { createTerrainWindowVertices, type TerrainWindowVertices } from "../../src/scene/world/movement/core/terrainWindowVertices";
import { terrainLocalToWorld, terrainWorldToLocal } from "../../src/scene/world/movement/core/terrainTrace";
import { chooseSeamlessRequest, seededSeamlessAnchor, SEAMLESS_LEVEL_ANCHOR_CONSTANTS } from "../../src/scene/world/seamlessLevelAnchor";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";
import {
  flatSm1Cell, sm1GateCases, sm1GateSetupOf, sm1HeightColumns, sm1MainTerrain, sm1Q3HeightsManifestSha256, sm1Q3HeightsSha256, sm1TerrainScale, sm1Windows,
  terrainCellOf, type Sm1GateCase, type Sm1GateSetup,
} from "../fixtures/movement/sm1TerrainWindowFixtures";

const rules = committedMovementRules();
const pawnProbeExtent = { x: 9, y: 9, z: 23 };
const halfWindowOf = (terrain: CollisionTerrainPlacement) =>
  ({ x: terrain.terrainScale[0] * Math.floor(terrain.heightmapWidth / 2), y: terrain.terrainScale[1] * Math.floor(terrain.heightmapHeight / 2) });

function windowAt(mainTileId: string, mainTerrain: CollisionTerrainPlacement, origin: readonly [number, number], cells: readonly CollisionCell[]): TerrainWindowVertices {
  const halfWindow = halfWindowOf(mainTerrain);
  return createTerrainWindowVertices(terrainWindowPlacement(mainTileId, { x: origin[0] + halfWindow.x, y: origin[1] + halfWindow.y }, mainTerrain), cells);
}

const gateSetupTerrain = (setup: Sm1GateSetup): CollisionTerrainPlacement =>
  ({ location: setup.location, terrainScale: sm1TerrainScale, heightmapWidth: setup.HX, heightmapHeight: setup.HY });

const gateSetupWindow = (setup: Sm1GateSetup, cells: readonly CollisionCell[] = []) =>
  windowAt(setup.mainTileId, gateSetupTerrain(setup), [setup.toLocal[0]!, setup.toLocal[1]!], cells);

const verticalProbe = (x: number, y: number, startZ: number, endZ: number): CollisionSweep =>
  ({ start: { x, y, z: startZ }, end: { x, y, z: endZ }, extent: pawnProbeExtent });

const sweepOfCase = (row: Sm1GateCase): CollisionSweep => ({
  start: { x: row.start[0], y: row.start[1], z: row.start[2] }, end: { x: row.end[0], y: row.end[1], z: row.end[2] },
  extent: { x: row.extent[0], y: row.extent[1], z: row.extent[2] },
});

const gateCase = (file: string, line: number) => sm1GateCases.cases.find(row => row.file === file && row.line === line)!;

describe("terrain window placement on the seamless anchor (SM-1 R1, R5)", () => {
  it("holds q3-heights.json verbatim as the SM-1 manifest pins it", () => {
    expect(sm1Q3HeightsSha256()).toBe(sm1Q3HeightsManifestSha256);
  });

  it.each(sm1Windows.windows)("puts the $file line $line window at anchor - 128 * floor(HX / 2), the anchor on the 8192 step from the main TerrainInfo", row => {
    const mainTerrain = sm1MainTerrain(row.mainTileId), halfWindow = halfWindowOf(mainTerrain);
    const anchor = { x: row.window[0] + halfWindow.x, y: row.window[1] + halfWindow.y };
    expect(terrainWindowPlacement(row.mainTileId, anchor, mainTerrain).origin).toEqual({ x: row.window[0], y: row.window[1] });
    const anchorStep = SEAMLESS_LEVEL_ANCHOR_CONSTANTS.anchorStep.value;
    expect(Number.isInteger((anchor.x - mainTerrain.location[0]) / anchorStep) && Number.isInteger((anchor.y - mainTerrain.location[1]) / anchorStep)).toBe(true);
    expect(chooseSeamlessRequest({ x: row.position[0], y: row.position[1] }, seededSeamlessAnchor(anchor))).toBe(!row.anchorSettled);
  });

  it.each(sm1GateCases.gateSetups)("frames the $file gateSetup window at its captured toLocal, height origin offset 32767 included", setup => {
    const { frame } = gateSetupWindow(setup);
    const localOrigin = terrainLocalToWorld(frame, { x: 0, y: 0, z: 0 });
    expect([localOrigin.x, localOrigin.y]).toEqual([setup.toLocal[0], setup.toLocal[1]]);
    expect(localOrigin.z).toBeCloseTo(setup.toLocal[2]!, 2);
    expect([1 / frame.scale.x, 1 / frame.scale.y]).toEqual([setup.toLocal[3], setup.toLocal[7]]);
    expect(1 / frame.scale.z).toBeCloseTo(setup.toLocal[11]!, 6);
  });
});

describe("terrain window endpoint gate (SM-1 R5)", () => {
  it.each(sm1GateCases.cases.filter(row => row.check === "gate-only"))("$file line $line, $label: passes exactly when the native trace hit", row => {
    const window = gateSetupWindow(sm1GateSetupOf(row.file));
    const start = terrainWorldToLocal(window.frame, { x: row.start[0], y: row.start[1], z: row.start[2] });
    const end = terrainWorldToLocal(window.frame, { x: row.end[0], y: row.end[1], z: row.end[2] });
    expect([start.x, start.y, end.x, end.y]).toEqual([row.localStart[0], row.localStart[1], row.localEnd[0], row.localEnd[1]]);
    expect(terrainWindowGatePasses(window.placement, { start, end, extentX: row.extent[0] / window.frame.scale.x }, rules)).toBe(row.ret === 0);
  });
});

describe("terrain window vertices from each tile's own TERR frame (SM-1 R4)", () => {
  const mainTerrain1520 = sm1MainTerrain("15_20");
  const southEdgeCell1520 = flatSm1Cell("15_20", "chunk-2-3", { firstColumn: 176, firstRow: 240, columns: 17, rows: 16 });
  const misplacedCell1521 = flatSm1Cell("15_21", "chunk-2-1", { firstColumn: 176, firstRow: 80, columns: 17, rows: 21 });
  const anchorStepFourWindow = sm1Windows.windows.find(row => row.file === "sm1-a20.jsonl" && row.line === 11)!.window;

  it("hits flat 15_20 terrain at Y 98100 and misses at Y 98200 and Y 110000, where the window rows hold 15_21 vertices at Y 65536 onward", () => {
    const window = windowAt("15_20", mainTerrain1520, anchorStepFourWindow, [southEdgeCell1520, misplacedCell1521]);
    expect(traceTerrainWindow(window, verticalProbe(-140000, 98100, 4000, -9000), rules)).toMatchObject({ quad: { tileId: "15_20", cellId: "15_20/chunk-2-3" } });
    expect(traceTerrainWindow(window, verticalProbe(-140000, 98200, 4000, -9000), rules)).toBeNull();
    expect(traceTerrainWindow(window, verticalProbe(-140000, 110000, 4000, -9000), rules)).toBeNull();
    expect(window.quadAt(122, 155)).toMatchObject({ tileId: "15_21", cellId: "15_21/chunk-2-1" });
    expect(terrainLocalToWorld(window.frame, window.vertexAt(122, 155)!)).toMatchObject({ x: -140032, y: 65536 + 91 * 128 });
  });

  it("misses g15 lines 17 and 18, which pass the gate onto 15_21 vertices", () => {
    const cell1521 = flatSm1Cell("15_21", "chunk-2-0", { firstColumn: 160, firstRow: 56, columns: 11, rows: 11 });
    for (const line of [17, 18]) {
      const row = gateCase("sm1-g15.jsonl", line);
      expect(row).toMatchObject({ check: "full-trace", ret: 1 });
      const window = gateSetupWindow(sm1GateSetupOf(row.file), [cell1521]);
      const start = terrainWorldToLocal(window.frame, sweepOfCase(row).start), end = terrainWorldToLocal(window.frame, sweepOfCase(row).end);
      expect(terrainWindowGatePasses(window.placement, { start, end, extentX: row.extent[0] / window.frame.scale.x }, rules)).toBe(true);
      expect(window.quadAt(Math.floor(start.x), Math.floor(start.y))).toMatchObject({ tileId: "15_21" });
      expect(traceTerrainWindow(window, sweepOfCase(row), rules)).toBeNull();
    }
  });

  it("leaves a border quad without served bits absent until Step 2: g15 line 27 misses beside the line 25 hit", () => {
    const cornerCell1520 = flatSm1Cell("15_20", "chunk-3-3", { firstColumn: 240, firstRow: 240, columns: 16, rows: 16 });
    const window = gateSetupWindow(sm1GateSetupOf("sm1-g15.jsonl"), [cornerCell1520]);
    expect(traceTerrainWindow(window, sweepOfCase(gateCase("sm1-g15.jsonl", 25)), rules)).toMatchObject({ quad: { tileId: "15_20", cellId: "15_20/chunk-3-3" } });
    const borderRow = gateCase("sm1-g15.jsonl", 27);
    expect(borderRow).toMatchObject({ check: "full-trace", ret: 1 });
    expect(traceTerrainWindow(window, sweepOfCase(borderRow), rules)).toBeNull();
  });

  it("samples the 19_20 column 255 and 20_20 column 0 vertices of q3 in their own frames, with only their sample differences, and keeps the border quad absent", () => {
    const { west, east, westColumn255, eastColumn0, largestDifference, atY81920 } = sm1HeightColumns;
    const columnCell = (tileId: string, column: number, location: CollisionTerrainPlacement["location"], samples: readonly number[]) =>
      terrainCellOf(tileId, `column-${column}`, location, { firstColumn: column, firstRow: 0, columns: 1, rows: samples.length }, (_, row) => samples[row]!);
    const westCell = columnCell("19_20", 255, west.location, westColumn255), eastCell = columnCell("20_20", 0, east.location, eastColumn0);
    const window = windowAt("20_20", sm1MainTerrain("20_20"), [-16384, 65536], [westCell, eastCell]);
    for (const { row, difference } of [largestDifference, atY81920]) {
      const westVertex = terrainLocalToWorld(window.frame, window.vertexAt(127, row)!), eastVertex = terrainLocalToWorld(window.frame, window.vertexAt(128, row)!);
      expect([westVertex.x, westVertex.y, eastVertex.x, eastVertex.y]).toEqual([-128, 65536 + row * 128, 0, 65536 + row * 128]);
      expect(westVertex.z - eastVertex.z).toBeCloseTo(difference, 6);
      expect(window.quadAt(127, row)).toBeNull();
    }
  });
});
