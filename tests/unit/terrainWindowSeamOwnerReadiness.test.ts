import { describe, expect, it } from "vitest";
import { createCollisionWorld, singleTileLevelScope, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { pawnRules, syntheticPawnHalfHeight } from "../fixtures/movement/pawnWorldFixtures";
import { servedTerrainBorder, servedTerrainBorderCell, servedTerrainBorderOwnership } from "../fixtures/movement/servedTerrainBorderFixtures";
import { sm1MainTerrain } from "../fixtures/movement/sm1TerrainWindowFixtures";
import { sm1BorderWalks } from "../fixtures/movement/sm1BorderWalkFixtures";

const mainTileId = "20_20", westTileId = "19_20", eastChunkId = "chunk-0-2", westChunkId = "chunk-3-2";
const windowOneAnchor = { x: 8192, y: 90112 };
const seamRowY = 82100;
const lastWalkingFrameBeforeStrip = { x: 32.40556335449219, z: -3582.249755859375 };
const seamFloorCentreZ = lastWalkingFrameBeforeStrip.z;
const integrationFloorMissX = { desktop: -10.82, mobile: -0.38 };
const frameSourceUnitsOf = { desktop: 16, mobile: 8 };
const framesToMiss = 3;
const localPlayerId = "local-player";
const walkSpeeds = { walk: 80, run: 115 };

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
    pawnTraits: () => ({ isLocalPlayer: true, walkAnimationFramesInMove: null, flies: false }) });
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
