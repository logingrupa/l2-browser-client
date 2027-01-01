import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { CollisionCell } from "../../src/scene/world/movement/core/collisionCell";
import { collisionCellOwnership, residencyFootprintFromSource } from "../../src/scene/world/nativeTileChunkFootprints";
import { createCollisionWorld, singleTileLevelScope, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { createNativeTileChunkResidency, type LoadedResidencyChunk, type ResidencyChunk } from "../../src/scene/world/nativeTileChunkResidency";
import { worldResidencySettingsForChunkEdge } from "../../src/scene/world/worldResidencyRing";
import { sourceDistanceToWorld, sourcePositionToWorld } from "../../src/world/sourceFrame";
import type { WorldEvent } from "../../src/world/worldTypes";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { collisionTileArrays } from "../fixtures/movement/movementCollisionFixtures";
import { pawnRules, sourcedHumanFighterSpeed, syntheticPawnHalfHeight, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { servedTerrainBorder, servedTerrainBorderCell, servedTerrainBorderOwnership } from "../fixtures/movement/servedTerrainBorderFixtures";
import { sm1MainTerrain } from "../fixtures/movement/sm1TerrainWindowFixtures";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const mainTileId = "20_20", westTileId = "19_20";
const localPlayerId = "local-player";
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });

interface IntegrationSeamHold {
  readonly label: string;
  readonly heldX: number;
  readonly crossedX: number;
  readonly rowY: number;
  readonly centreZ: number;
  readonly windowAnchor: { readonly x: number; readonly y: number };
  readonly westChunkId: string;
  readonly eastChunkId: string;
}

const integrationSeamHolds: readonly IntegrationSeamHold[] = [
  { label: "w3 desktop east to west", heldX: 30.70098876953125, crossedX: -15.29901123046875, rowY: 82100, centreZ: -3581.94921875,
    windowAnchor: { x: 8192, y: 90112 }, westChunkId: "chunk-3-2", eastChunkId: "chunk-0-2" },
  { label: "w3 mobile east to west", heldX: 20.489498138427734, crossedX: -25.510501861572266, rowY: 82100, centreZ: -3581.57080078125,
    windowAnchor: { x: 8192, y: 90112 }, westChunkId: "chunk-3-2", eastChunkId: "chunk-0-2" },
  { label: "w7 mobile east to west, steepest row", heldX: 24.551532745361328, crossedX: -21.448467254638672, rowY: 77952, centreZ: -3699.172607421875,
    windowAnchor: { x: 8192, y: 81920 }, westChunkId: "chunk-3-1", eastChunkId: "chunk-0-1" },
];
const pinnedWestEdgeX = -256;

if (!sourcedHumanFighterSpeed.isSourced) throw new Error("the sourced human fighter speed is unresolved");
const sourcedSpeeds = { walk: sourcedHumanFighterSpeed.walkSourceUnitsPerSecond, run: sourcedHumanFighterSpeed.runSourceUnitsPerSecond, nonAttackSpeedRate: 1 };

const servedRecord = (tileId: string, chunkId: string) => servedTerrainBorder.cells.find(cell => cell.tileId === tileId && cell.chunkId === chunkId)!;
const emptyCollisionTile = (tileId: string) => decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays()), tileId);

function servedSeamCells(hold: IntegrationSeamHold) {
  return [{ tileId: mainTileId, chunkId: hold.eastChunkId }, { tileId: westTileId, chunkId: hold.westChunkId }].map(({ tileId, chunkId }) => {
    const ownership = servedTerrainBorderOwnership(tileId, chunkId), cell = servedTerrainBorderCell(tileId, chunkId);
    const chunk: ResidencyChunk = { tileId, chunkId, cellId: cell.cellId, footprint: residencyFootprintFromSource(ownership), ownership };
    return { chunk, cell };
  });
}

function seamResidency(hold: IntegrationSeamHold, westCollisionArrives: Promise<void>) {
  const engine = new NullEngine(), scene = new Scene(engine);
  const world: CollisionWorld = createCollisionWorld();
  const seamCells = servedSeamCells(hold);
  world.setLevelScope({ ...singleTileLevelScope(mainTileId, sm1MainTerrain(mainTileId), hold.windowAnchor, seamCells.map(({ chunk }) => chunk)),
    attachedTileIds: [westTileId] });
  const westRecord = servedRecord(westTileId, hold.westChunkId);
  const chunkEdgeSourceUnits = (westRecord.vertexRectangle[3] - 1) * westRecord.terrainScale[1];
  const heldFocus = sourcePositionToWorld({ x: hold.heldX, y: hold.rowY, z: hold.centreZ });
  const visualLoadSignals: AbortSignal[] = [];
  const residency = createNativeTileChunkResidency({
    scene, collisionWorld: world, settings: worldResidencySettingsForChunkEdge(sourceDistanceToWorld(chunkEdgeSourceUnits)),
    chunks: seamCells.map(({ chunk }) => chunk), initialFocus: heldFocus, focusPosition: () => heldFocus,
    loadChunkCollision: async chunk => {
      if (chunk.tileId === westTileId) await westCollisionArrives;
      return { collisionCell: seamCells.find(seamCell => seamCell.chunk.cellId === chunk.cellId)!.cell, collisionTile: emptyCollisionTile(chunk.tileId) };
    },
    loadChunk: (_chunk, signal) => { visualLoadSignals.push(signal); return new Promise<LoadedResidencyChunk>(() => {}); },
  });
  releases.push(() => { residency.dispose(); scene.dispose(); engine.dispose(); });
  return { world, residency, visualLoadSignals, westCellId: seamCells[1]!.cell.cellId };
}

function westwardWalk(world: CollisionWorld, hold: IntegrationSeamHold, startX: number) {
  const presenter = createMovementPresenter({ collisionWorld: world, rules: pawnRules, reportIntent: () => {},
    validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: true, runStart: npcRunsFromFirstTick, flies: false }) });
  const feetZ = hold.centreZ - syntheticPawnHalfHeight;
  presenter.applyEvent({ type: "move", entityId: localPlayerId, origin: { x: startX, y: hold.rowY, z: feetZ }, destination: { x: -600, y: hold.rowY, z: feetZ },
    moveType: pawnRules.pawn.walkMoveType, speeds: sourcedSpeeds, collision: { radius: 9, height: syntheticPawnHalfHeight } } satisfies WorldEvent);
  const frameSeconds = (hold.heldX - hold.crossedX) / sourcedSpeeds.walk;
  return () => {
    presenter.advance(frameSeconds);
    return presenter.inspection().pawns.find(pawn => pawn.entityId === localPlayerId)!;
  };
}

describe("seam owner collision residency on the integration holds (world-tile-border on integration 64741090)", () => {
  it.each(integrationSeamHolds)("pins the served $westChunkId and $eastChunkId cells whose ownership is the collisionCellOwnership of the full vertex rectangle ($label)", hold => {
    for (const [tileId, chunkId] of [[westTileId, hold.westChunkId], [mainTileId, hold.eastChunkId]] as const) {
      const record = servedRecord(tileId, chunkId), served = servedTerrainBorderCell(tileId, chunkId);
      const [firstColumn, firstRow, columns, rows] = record.vertexRectangle;
      const fullRectangleCell: CollisionCell = { ...served, terrain: { ...served.terrain!, firstColumn, firstRow, columns, rows } };
      expect(collisionCellOwnership(fullRectangleCell)).toEqual(servedTerrainBorderOwnership(tileId, chunkId));
    }
  });

  it.each(integrationSeamHolds)("holds the $label frame at X $heldX while only the column 255 owner collision loads, then crosses onto that cell's border quad with every visual load still pending", async hold => {
    let westCollisionArrived = () => {};
    const { world, residency, visualLoadSignals, westCellId } = seamResidency(hold, new Promise<void>(resolve => { westCollisionArrived = resolve; }));
    await flush();
    expect(world.inspection().missingCellIds).toEqual([westCellId]);
    const frameOf = westwardWalk(world, hold, hold.heldX);
    expect(frameOf()).toMatchObject({ heldReason: "collision-not-ready", readiness: "cell-not-resident", mode: "walking", lastFloorMiss: null });
    westCollisionArrived();
    await flush();
    expect(residency.inspection()).toMatchObject({ collisionResidentChunkCount: 2, loadedChunkCount: 0 });
    expect(visualLoadSignals.length).toBeGreaterThan(0);
    const crossed = frameOf();
    expect(crossed).toMatchObject({ heldReason: null, mode: "walking", lastFloorMiss: null, floor: { kind: "terrain", cellId: westCellId } });
    expect(crossed.location.x).toBeLessThan(0);
  });

  it.each(integrationSeamHolds)("never holds a steady $label walk across the seam once the level set has settled, while every visual load is pending", async hold => {
    const { world, residency } = seamResidency(hold, Promise.resolve());
    await flush();
    expect(world.inspection().missingCellIds).toEqual([]);
    const frameStep = hold.heldX - hold.crossedX;
    const frameOf = westwardWalk(world, hold, hold.heldX);
    const frames: ReturnType<typeof frameOf>[] = [];
    while (frames.length === 0 || frames.at(-1)!.location.x - frameStep > pinnedWestEdgeX) frames.push(frameOf());
    expect(frames.map(frame => frame.heldReason)).toEqual(frames.map(() => null));
    expect(frames.map(frame => frame.lastFloorMiss)).toEqual(frames.map(() => null));
    expect(frames.every(frame => frame.mode === "walking" && frame.floor?.kind === "terrain")).toBe(true);
    expect(frames.some(frame => frame.location.x < -128)).toBe(true);
    expect(residency.inspection().loadedChunkCount).toBe(0);
  });
});
