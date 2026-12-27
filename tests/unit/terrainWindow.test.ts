import { describe, expect, it } from "vitest";
import type { CollisionCell, CollisionTerrainPlacement } from "../../src/scene/world/movement/core/collisionCell";
import type { CollisionSweep } from "../../src/scene/world/movement/core/collisionTrace";
import { createCollisionWorld, singleTileLevelScope } from "../../src/scene/world/movement/core/collisionWorld";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import { terrainWindowGatePasses, traceTerrainWindow } from "../../src/scene/world/movement/core/terrainWindow";
import { terrainWindowPlacement } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { terrainFrame, terrainLocalToWorld, terrainWorldToLocal } from "../../src/scene/world/movement/core/terrainTrace";
import { chooseSeamlessRequest, seededSeamlessAnchor, SEAMLESS_LEVEL_ANCHOR_CONSTANTS } from "../../src/scene/world/seamlessLevelAnchor";
import { committedMovementRules } from "../fixtures/movement/movementCollisionFixtures";
import {
  flatSm1Cell, sm1FlatHeightSample, sm1GateCases, sm1GateSetupOf, sm1MainTerrain, sm1Q3HeightsSha256, sm1Q3ReissueSource, sm1TerrainScale,
  sm1Windows, terrainCellOf, type Sm1GateCase, type Sm1GateSetup,
} from "../fixtures/movement/sm1TerrainWindowFixtures";
import { sm2Q7InteriorQuad, sm2Q7Window, sm2Q9EdgeWindow, sm2Q9FlatTestTerrainLocation } from "../fixtures/movement/sm2SeamFixtures";
import { terrainWindowAnchorOfOrigin, terrainWindowAtOrigin } from "../fixtures/movement/terrainWindowAtOrigin";

const rules = committedMovementRules();
const pawnProbeExtent = { x: 9, y: 9, z: 23 };
const gateSetupTerrain = (setup: Sm1GateSetup): CollisionTerrainPlacement =>
  ({ location: setup.location, terrainScale: sm1TerrainScale, heightmapWidth: setup.HX, heightmapHeight: setup.HY });

const gateSetupWindow = (setup: Sm1GateSetup, cells: readonly CollisionCell[] = []) =>
  terrainWindowAtOrigin(setup.mainTileId, gateSetupTerrain(setup), [setup.toLocal[0]!, setup.toLocal[1]!], cells);

const verticalProbe = (x: number, y: number, startZ: number, endZ: number): CollisionSweep =>
  ({ start: { x, y, z: startZ }, end: { x, y, z: endZ }, extent: pawnProbeExtent });

const sweepOfCase = (row: Sm1GateCase): CollisionSweep => ({
  start: { x: row.start[0], y: row.start[1], z: row.start[2] }, end: { x: row.end[0], y: row.end[1], z: row.end[2] },
  extent: { x: row.extent[0], y: row.extent[1], z: row.extent[2] },
});

const gateCase = (file: string, line: number) => sm1GateCases.cases.find(row => row.file === file && row.line === line)!;

describe("terrain window placement on the seamless anchor (SM-1 R1, R5)", () => {
  it(`holds q3-heights.json verbatim as ${sm1Q3ReissueSource.batchManifest} pins it`, () => {
    expect(sm1Q3HeightsSha256()).toBe(sm1Q3ReissueSource.q3HeightsSha256);
  });

  it.each(sm1Windows.windows)("puts the $file line $line window at anchor - 128 * floor(HX / 2), the anchor on the 8192 step from the main TerrainInfo", row => {
    const mainTerrain = sm1MainTerrain(row.mainTileId), anchor = terrainWindowAnchorOfOrigin(mainTerrain, row.window);
    expect(terrainWindowPlacement(row.mainTileId, anchor, mainTerrain).origin).toEqual({ x: row.window[0], y: row.window[1] });
    const anchorStep = SEAMLESS_LEVEL_ANCHOR_CONSTANTS.anchorStep.value;
    expect(Number.isInteger((anchor.x - mainTerrain.location[0]) / anchorStep) && Number.isInteger((anchor.y - mainTerrain.location[1]) / anchorStep)).toBe(true);
    expect(chooseSeamlessRequest({ x: row.position[0], y: row.position[1] }, seededSeamlessAnchor(anchor))).toBe(!row.anchorSettled);
  });

  it.each(sm1GateCases.gateSetups)("frames the $file gateSetup window at its captured toLocal, height origin offset 32767 included", setup => {
    const { frame } = gateSetupWindow(setup);
    const localOrigin = terrainLocalToWorld(frame, { x: 0, y: 0, z: 0 });
    expect([localOrigin.x, localOrigin.y]).toEqual([setup.toLocal[0], setup.toLocal[1]]);
    expect(Math.fround(localOrigin.z)).toBe(setup.toLocal[2]);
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
    const window = terrainWindowAtOrigin("15_20", mainTerrain1520, anchorStepFourWindow, [southEdgeCell1520, misplacedCell1521]);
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
});

describe("terrain window quad bits from the owning tile at its own index (SM-2 R7, q7)", () => {
  const { window: windowQuad, ownerTileId, ownerQuad, world, corners, probeExtent } = sm2Q7InteriorQuad;
  const mainTerrain = sm1MainTerrain(sm2Q7Window.mainTileId), ownerTerrain = sm1MainTerrain(ownerTileId), ownerFrame = terrainFrame(ownerTerrain);
  const anchor = terrainWindowAnchorOfOrigin(mainTerrain, sm2Q7Window.origin);
  const ownerSampleOf = (corner: readonly [number, number, number]) => terrainWorldToLocal(ownerFrame, { x: corner[0], y: corner[1], z: corner[2] }).z;
  const ownerVertexWorld = (column: number, row: number) => terrainLocalToWorld(ownerFrame, { x: column, y: row, z: 0 });
  const ownerHeightAt = (column: number, row: number) => {
    const vertex = ownerVertexWorld(column, row), corner = corners.find(([x, y]) => x === vertex.x && y === vertex.y);
    if (corner === undefined) throw new Error(`q7 holds no corner at ${ownerTileId} vertex ${column}, ${row}.`);
    return Math.round(ownerSampleOf(corner));
  };
  const withEdgeTurn = (cell: CollisionCell, edgeTurn: 0 | 1): CollisionCell => ({ ...cell, terrain: { ...cell.terrain!, edgeTurn: Uint8Array.of(edgeTurn) } });
  const ownerCellId = `${ownerTileId}/chunk-3-2`, mainCellId = `${sm2Q7Window.mainTileId}/chunk-1-2`;
  const ownerCell = (edgeTurn: 0 | 1) => withEdgeTurn(terrainCellOf(ownerTileId, "chunk-3-2", ownerTerrain.location,
    { firstColumn: ownerQuad[0], firstRow: ownerQuad[1], columns: 2, rows: 2 }, ownerHeightAt), edgeTurn);
  const mainCellAtWindowIndex = withEdgeTurn(terrainCellOf(sm2Q7Window.mainTileId, "chunk-1-2", mainTerrain.location,
    { firstColumn: windowQuad[0], firstRow: windowQuad[1], columns: 2, rows: 2 }, () => sm1FlatHeightSample), sm2Q7InteriorQuad.mainAuthoredEdgeTurnAtWindowIndex);

  function q7World(ownerEdgeTurn: 0 | 1) {
    const collisionWorld = createCollisionWorld();
    const levelCells = [
      { cellId: ownerCellId, tileId: ownerTileId, ownership: { minimumX: -8192, minimumY: 81920, maximumX: 0, maximumY: 90112 } },
      { cellId: mainCellId, tileId: sm2Q7Window.mainTileId, ownership: { minimumX: 8192, minimumY: 81920, maximumX: 16384, maximumY: 90112 } },
    ];
    for (const { cellId, ownership } of levelCells) collisionWorld.requireCell(cellId, ownership);
    collisionWorld.addCell(ownerCellId, ownerCell(ownerEdgeTurn));
    collisionWorld.addCell(mainCellId, mainCellAtWindowIndex);
    collisionWorld.setLevelScope({ ...singleTileLevelScope(sm2Q7Window.mainTileId, mainTerrain, anchor, levelCells), attachedTileIds: [ownerTileId] });
    return collisionWorld;
  }

  const probeQ7Quad = (ownerEdgeTurn: 0 | 1) => singleLineCheck(q7World(ownerEdgeTurn), {
    start: { x: world[0], y: world[1], z: -3500 }, end: { x: world[0], y: world[1], z: -3800 }, extent: { x: probeExtent[0], y: probeExtent[1], z: probeExtent[2] },
  }, rules);

  it("puts the q7 corners on the 19_20 height lattice in its own frame", () => {
    for (const corner of corners) expect(Math.abs(ownerSampleOf(corner) - Math.round(ownerSampleOf(corner)))).toBeLessThan(1e-6);
  });

  it("reads the owner's edge bit 0 at (246, 147), not main's 1 at window (118, 147), and hits Z -3636.48 as the client does", () => {
    expect(sm2Q7InteriorQuad).toMatchObject({ mainAuthoredEdgeTurnAtWindowIndex: 1, ownerAuthoredEdgeTurnAtOwnIndex: 0 });
    const hit = probeQ7Quad(sm2Q7InteriorQuad.ownerAuthoredEdgeTurnAtOwnIndex);
    expect(hit).toMatchObject({ source: "terrain-heightmap", primitive: { kind: "terrain", tileId: ownerTileId, cellId: ownerCellId, quadIndex: 0 } });
    expect(hit!.location.z).toBeCloseTo(sm2Q7InteriorQuad.hitZAsIs, 2);
  });

  it("hits Z -3632.77 when the quad's edge bit is 1, as the client does with its window bit flipped", () => {
    expect(probeQ7Quad(1)!.location.z).toBeCloseTo(sm2Q7InteriorQuad.hitZWithWindowEdgeTurnFlipped, 2);
  });
});

describe("terrain window at a map edge whose +X neighbour the client lacks (SM-2 R9, q9)", () => {
  it("keeps the window, hits up to X 196352 and misses from X 196416 on, past the R5 gate over the window's last quad", () => {
    const { mainTileId, origin, lastTerrainHitX, firstMissX, scanStep, scanY } = sm2Q9EdgeWindow;
    const mainTerrain: CollisionTerrainPlacement = { location: sm2Q9FlatTestTerrainLocation, terrainScale: sm1TerrainScale, heightmapWidth: 256, heightmapHeight: 256 };
    const edgeCell = terrainCellOf(mainTileId, "chunk-3-2", sm2Q9FlatTestTerrainLocation, { firstColumn: 240, firstRow: 120, columns: 16, rows: 16 }, () => sm1FlatHeightSample);
    const window = terrainWindowAtOrigin(mainTileId, mainTerrain, origin, [edgeCell]);
    expect(window.placement.origin).toEqual({ x: origin[0], y: origin[1] });
    for (let x = lastTerrainHitX - 4 * scanStep; x <= lastTerrainHitX; x += scanStep) {
      expect(traceTerrainWindow(window, verticalProbe(x, scanY, 4000, -9000), rules), `X ${x}`).toMatchObject({ quad: { tileId: mainTileId } });
    }
    const tileEastEdgeX = origin[0] + 256 * 128;
    for (let x = firstMissX; x <= tileEastEdgeX + 4 * scanStep; x += scanStep) {
      expect(traceTerrainWindow(window, verticalProbe(x, scanY, 4000, -9000), rules), `X ${x}`).toBeNull();
    }
  });
});
