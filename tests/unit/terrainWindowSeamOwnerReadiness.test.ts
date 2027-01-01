import { describe, expect, it } from "vitest";
import {
  createCollisionWorld, singleTileLevelScope, terrainWindowNeighbourDetachedPrefix, terrainWindowNeighbourPendingPrefix, terrainWindowNeighbourUnavailablePrefix,
  type CollisionLevelCell, type CollisionWorld,
} from "../../src/scene/world/movement/core/collisionWorld";
import { createTerrainWindowVertices } from "../../src/scene/world/movement/core/terrainWindowVertices";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { pawnRules, syntheticPawnHalfHeight, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { servedTerrainBorder, servedTerrainBorderCell, servedTerrainBorderOwnership } from "../fixtures/movement/servedTerrainBorderFixtures";
import { sm1MainTerrain } from "../fixtures/movement/sm1TerrainWindowFixtures";
import { sm1BorderWalks } from "../fixtures/movement/sm1BorderWalkFixtures";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const mainTileId = "20_20", westTileId = "19_20", eastChunkId = "chunk-0-2", westChunkId = "chunk-3-2";
const windowOneAnchor = { x: 8192, y: 90112 };
const seamRowY = 82100;
const lastWalkingFrameBeforeStrip = { x: 32.40556335449219, z: -3582.249755859375 };
const seamFloorCentreZ = lastWalkingFrameBeforeStrip.z;
const integrationFloorMissX = { desktop: -10.82, mobile: -0.38 };
const frameSourceUnitsOf = { desktop: 16, mobile: 8 };
const framesToMiss = 3;
const localPlayerId = "local-player";
const walkSpeeds = { walk: 80, run: 115, nonAttackSpeedRate: 1 };

const eastCell = servedTerrainBorderCell(mainTileId, eastChunkId), westCell = servedTerrainBorderCell(westTileId, westChunkId);
const eastOwnership = servedTerrainBorderOwnership(mainTileId, eastChunkId), westOwnership = servedTerrainBorderOwnership(westTileId, westChunkId);

function seamWorld(): CollisionWorld {
  const world = createCollisionWorld();
  world.requireCell(eastCell.cellId, eastOwnership);
  world.addCell(eastCell.cellId, eastCell);
  world.requireCell(westCell.cellId, westOwnership);
  const levelCells = [{ cellId: eastCell.cellId, tileId: mainTileId, ownership: eastOwnership }, { cellId: westCell.cellId, tileId: westTileId, ownership: westOwnership }];
  world.setLevelScope({ ...singleTileLevelScope(mainTileId, sm1MainTerrain(mainTileId), windowOneAnchor, levelCells), attachedTileIds: [westTileId] });
  return world;
}

function westwardPawn(world: CollisionWorld, startX: number) {
  const presenter = createMovementPresenter({ collisionWorld: world, rules: pawnRules, reportIntent: () => {},
    validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: true, runStart: npcRunsFromFirstTick, flies: false }) });
  const feetZ = seamFloorCentreZ - syntheticPawnHalfHeight;
  presenter.applyEvent({ type: "move", entityId: localPlayerId, origin: { x: startX, y: seamRowY, z: feetZ }, destination: { x: -600, y: seamRowY, z: feetZ },
    moveType: 0, speeds: walkSpeeds, collision: { radius: 9, height: syntheticPawnHalfHeight } } satisfies WorldEvent);
  return (frameSourceUnits: number) => {
    presenter.advance(frameSourceUnits / walkSpeeds.walk);
    return presenter.inspection().pawns.find(pawn => pawn.entityId === localPlayerId)!;
  };
}

describe("seam owner cell readiness on the w3 east to west leg (world-tile-border Step 2 integration run)", () => {
  it("replays the served 19_20 and 20_20 seam cells of the integration store on window (-8192, 73728)", () => {
    expect(servedTerrainBorder.catalogSha256).toMatch(/^75c84c6e/);
    expect(servedTerrainBorder.cells.filter(cell => [westChunkId, eastChunkId].includes(cell.chunkId) && [westTileId, mainTileId].includes(cell.tileId))
      .map(cell => [cell.tileId, cell.payloadSha256.slice(0, 8)])).toEqual([[westTileId, "307fd9b0"], [mainTileId, "208f2b13"]]);
    expect(seamWorld().terrainWindowPlacement()!.origin).toEqual({ x: -8192, y: 73728 });
    const leg = sm1BorderWalks.walks.find(walk => walk.file === "sm1-w3.jsonl")!.legs.find(candidate => candidate.label === "east to west")!;
    expect([leg.start[1], leg.to[1]]).toEqual([seamRowY, seamRowY]);
  });

  it("is cell-not-resident under the border quad whose column 255 owner cell is required but not resident, though GetSWMapXY gives X -0.38 to 20_20", () => {
    const world = seamWorld();
    expect(world.collisionReadiness({ x: lastWalkingFrameBeforeStrip.x, y: seamRowY })).toBe("ready");
    for (const x of Object.values(integrationFloorMissX)) expect(world.collisionReadiness({ x, y: seamRowY }), String(x)).toBe("cell-not-resident");
    world.addCell(westCell.cellId, westCell);
    for (const x of Object.values(integrationFloorMissX)) expect(world.collisionReadiness({ x, y: seamRowY }), String(x)).toBe("ready");
  });

  it.each(Object.entries(integrationFloorMissX))("holds the %s walk at the frame that would end at X %d over the unloaded border quad instead of a floor miss, then crosses once the cell is resident", (label, endX) => {
    const frameSourceUnits = frameSourceUnitsOf[label as keyof typeof frameSourceUnitsOf];
    const world = seamWorld();
    const frameOf = westwardPawn(world, endX + framesToMiss * frameSourceUnits);
    const frames = Array.from({ length: framesToMiss }, () => frameOf(frameSourceUnits));
    expect(frames.map(frame => frame.lastFloorMiss)).toEqual([null, null, null]);
    expect(frames.at(-1)).toMatchObject({ heldReason: "collision-not-ready", readiness: "cell-not-resident", mode: "walking" });
    expect(frames.at(-1)!.location.x).toBeCloseTo(endX + frameSourceUnits, 3);
    world.addCell(westCell.cellId, westCell);
    const crossed = frameOf(frameSourceUnits);
    expect(crossed).toMatchObject({ heldReason: null, mode: "walking", lastFloorMiss: null, floor: { kind: "terrain", cellId: westCell.cellId } });
    expect(crossed.location.x).toBeCloseTo(endX, 3);
  });
});

describe("border quad corner readiness on the w4 west to east leg, main 19_20 (world-tile-border on integration 64741090, mobile)", () => {
  const w4MainTileId = westTileId, w4EastTileId = mainTileId;
  const w4WindowAnchor = { x: -8192, y: 81920 };
  const lastWalkingFrame = { x: -132.390625, z: -3572.619873046875 };
  const integrationFloorMiss = { x: -112.84062194824219 };
  const mobileFrameSourceUnits = integrationFloorMiss.x - lastWalkingFrame.x;
  const borderQuad = { windowColumn: 191, windowRow: 129 };

  const westLevelCell: CollisionLevelCell = { cellId: westCell.cellId, tileId: w4MainTileId, ownership: westOwnership };
  const eastLevelCell: CollisionLevelCell = { cellId: eastCell.cellId, tileId: w4EastTileId, ownership: eastOwnership };
  const neighbourListPrefixes = [
    ["pendingTileIds", terrainWindowNeighbourPendingPrefix], ["unavailableTileIds", terrainWindowNeighbourUnavailablePrefix], ["detachedTileIds", terrainWindowNeighbourDetachedPrefix],
  ] as const;

  function admitEastTile(world: CollisionWorld): void {
    world.requireCell(eastCell.cellId, eastOwnership);
    world.setLevelScope({ ...singleTileLevelScope(w4MainTileId, sm1MainTerrain(w4MainTileId), w4WindowAnchor, [westLevelCell, eastLevelCell]), attachedTileIds: [w4EastTileId] });
  }

  function worldWithResidentWestCell(): CollisionWorld {
    const world = createCollisionWorld();
    world.requireCell(westCell.cellId, westOwnership);
    world.addCell(westCell.cellId, westCell);
    return world;
  }

  function w4World(): CollisionWorld {
    const world = worldWithResidentWestCell();
    admitEastTile(world);
    return world;
  }

  function w4WorldWithEastTileNotAdmitted(neighbourList: (typeof neighbourListPrefixes)[number][0]): CollisionWorld {
    const world = worldWithResidentWestCell();
    world.setLevelScope({ ...singleTileLevelScope(w4MainTileId, sm1MainTerrain(w4MainTileId), w4WindowAnchor, [westLevelCell]), [neighbourList]: [w4EastTileId] });
    return world;
  }

  function eastwardPawn(world: CollisionWorld) {
    const presenter = createMovementPresenter({ collisionWorld: world, rules: pawnRules, reportIntent: () => {},
      validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: true, runStart: npcRunsFromFirstTick, flies: false }) });
    const feetZ = lastWalkingFrame.z - syntheticPawnHalfHeight;
    presenter.applyEvent({ type: "move", entityId: localPlayerId, origin: { x: lastWalkingFrame.x, y: seamRowY, z: feetZ }, destination: { x: 600, y: seamRowY, z: feetZ },
      moveType: 0, speeds: walkSpeeds, collision: { radius: 9, height: syntheticPawnHalfHeight } } satisfies WorldEvent);
    return () => {
      presenter.advance(mobileFrameSourceUnits / walkSpeeds.walk);
      return presenter.inspection().pawns.find(pawn => pawn.entityId === localPlayerId)!;
    };
  }

  it("builds the border quad X -128..0 of window (-24576, 65536) from the 19_20 column 255 owner and the 20_20 column 0 cell, absent while that cell is not resident", () => {
    const world = w4World();
    const placement = world.terrainWindowPlacement()!;
    expect(placement.origin).toEqual({ x: -24576, y: 65536 });
    expect(createTerrainWindowVertices(placement, world.residentCells()).quadAt(borderQuad.windowColumn, borderQuad.windowRow)).toBeNull();
    world.addCell(eastCell.cellId, eastCell);
    expect(createTerrainWindowVertices(placement, world.residentCells()).quadAt(borderQuad.windowColumn, borderQuad.windowRow))
      .toMatchObject({ tileId: w4MainTileId, cellId: westCell.cellId });
  });

  it("is cell-not-resident at the integration floor miss X -112.84, whose owner cell is resident but whose 20_20 corner cell is required and not resident", () => {
    const world = w4World();
    expect(world.collisionReadiness({ x: lastWalkingFrame.x, y: seamRowY })).toBe("ready");
    expect(world.collisionReadiness({ x: integrationFloorMiss.x, y: seamRowY })).toBe("cell-not-resident");
    world.addCell(eastCell.cellId, eastCell);
    expect(world.collisionReadiness({ x: integrationFloorMiss.x, y: seamRowY })).toBe("ready");
  });

  it("holds the mobile frame that would end over the border quad instead of missing the floor, then crosses it once the 20_20 cell is resident", () => {
    const world = w4World();
    const frameOf = eastwardPawn(world);
    expect(frameOf()).toMatchObject({ heldReason: "collision-not-ready", readiness: "cell-not-resident", mode: "walking", lastFloorMiss: null,
      location: { x: lastWalkingFrame.x } });
    world.addCell(eastCell.cellId, eastCell);
    const frames = Array.from({ length: 4 }, () => frameOf());
    expect(frames.map(frame => frame.lastFloorMiss)).toEqual([null, null, null, null]);
    expect(frames.every(frame => frame.heldReason === null && frame.mode === "walking" && frame.floor?.kind === "terrain")).toBe(true);
    const onBorderQuad = frames.find(frame => frame.location.x > -128 && frame.location.x < 0);
    expect(onBorderQuad).toMatchObject({ floor: { cellId: westCell.cellId } });
  });

  it.each(neighbourListPrefixes)("reports the 20_20 corner tile from %s at the floor miss X -112.84 of the 19_20 border quad, whose own tile is admitted", (neighbourList, prefix) => {
    const world = w4WorldWithEastTileNotAdmitted(neighbourList);
    expect(createTerrainWindowVertices(world.terrainWindowPlacement()!, world.residentCells()).quadAt(borderQuad.windowColumn, borderQuad.windowRow)).toBeNull();
    expect(world.collisionReadiness({ x: lastWalkingFrame.x, y: seamRowY })).toBe("ready");
    expect(world.collisionReadiness({ x: integrationFloorMiss.x, y: seamRowY })).toBe(`${prefix}${w4EastTileId}`);
  });

  it("holds the mobile frame that would end over the border quad while 20_20 is pending, then crosses it once 20_20 is admitted and its cell is resident", () => {
    const world = w4WorldWithEastTileNotAdmitted("pendingTileIds");
    const frameOf = eastwardPawn(world);
    const pendingReadiness = `${terrainWindowNeighbourPendingPrefix}${w4EastTileId}`;
    expect(frameOf()).toMatchObject({ heldReason: pendingReadiness, readiness: pendingReadiness, mode: "walking", lastFloorMiss: null, location: { x: lastWalkingFrame.x } });
    admitEastTile(world);
    world.addCell(eastCell.cellId, eastCell);
    const frames = Array.from({ length: 4 }, () => frameOf());
    expect(frames.map(frame => frame.lastFloorMiss)).toEqual([null, null, null, null]);
    expect(frames.every(frame => frame.heldReason === null && frame.mode === "walking" && frame.floor?.kind === "terrain")).toBe(true);
    expect(frames.find(frame => frame.location.x > -128 && frame.location.x < 0)).toMatchObject({ floor: { cellId: westCell.cellId } });
  });

  it("does not hold on a quad whose corner grid point another required cell owns while a resident cell of the same tile holds that vertex, as at every chunk edge", () => {
    const world = createCollisionWorld();
    const ownerColumnEdgeX = eastOwnership.minimumX + sm1MainTerrain(mainTileId).terrainScale[0];
    const edgeOwnership = { ...eastOwnership, maximumX: ownerColumnEdgeX }, neighbourOwnership = { ...eastOwnership, minimumX: ownerColumnEdgeX };
    world.requireCell(eastCell.cellId, edgeOwnership);
    world.addCell(eastCell.cellId, eastCell);
    world.requireCell(`${mainTileId}/chunk-edge-neighbour`, neighbourOwnership);
    world.setLevelScope(singleTileLevelScope(mainTileId, sm1MainTerrain(mainTileId), windowOneAnchor, [{ cellId: eastCell.cellId, tileId: mainTileId, ownership: edgeOwnership },
      { cellId: `${mainTileId}/chunk-edge-neighbour`, tileId: mainTileId, ownership: neighbourOwnership }]));
    expect(world.collisionReadiness({ x: ownerColumnEdgeX / 2, y: seamRowY })).toBe("ready");
    expect(world.collisionReadiness({ x: ownerColumnEdgeX * 1.5, y: seamRowY })).toBe("cell-not-resident");
  });
});
