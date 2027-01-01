import { describe, expect, it } from "vitest";
import type { CollisionCell } from "../../src/scene/world/movement/core/collisionCell";
import type { ChunkOwnershipRectangle } from "../../src/scene/world/movement/core/collisionCellOwnership";
import { createCollisionWorld, singleTileLevelScope, type CollisionLevelScope, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { collisionTileArrays, emptyChunkArrays } from "../fixtures/movement/movementCollisionFixtures";
import { pawnRules, syntheticPawnHalfHeight, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { sm1MainTerrain } from "../fixtures/movement/sm1TerrainWindowFixtures";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const mainTileId = "15_20", misplacedTileId = "15_21", westTileId = "14_20";
const seededAnchor = { x: -147456, y: 81920 };
const chunkOwnership = (minimumX: number, minimumY: number): ChunkOwnershipRectangle =>
  ({ minimumX, minimumY, maximumX: minimumX + 8192, maximumY: minimumY + 8192 });
const southEdgeChunk = { cellId: "15_20/chunk-2-3", tileId: mainTileId, ownership: chunkOwnership(-147456, 90112) };
const westOfSouthEdgeChunk = { cellId: "15_20/chunk-1-3", tileId: mainTileId, ownership: chunkOwnership(-155648, 90112) };
const misplacedChunk = { cellId: "15_21/chunk-2-3", tileId: misplacedTileId, ownership: null };
const insideSouthEdgeChunk = { x: -140000, y: 95000 }, insideWestTile = { x: -164000, y: 95000 }, pastMisplacedBorder = { x: -140000, y: 99000 };
const deepInMisplacedTile = { x: -140000, y: 125000 };

const emptyCell = (cellId: string, tileId: string): CollisionCell => decodeNativeTileCollisionCell(readCollisionFixturePayload(emptyChunkArrays()), { cellId, tileId });
const emptyTile = (tileId: string) => decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays()), tileId);

function levelScope(overrides: Partial<CollisionLevelScope> = {}): CollisionLevelScope {
  return { ...singleTileLevelScope(mainTileId, sm1MainTerrain(mainTileId), seededAnchor, [southEdgeChunk, westOfSouthEdgeChunk, misplacedChunk]),
    attachedTileIds: [misplacedTileId], terrainOutsideTileIds: [misplacedTileId], ...overrides };
}

function scopedWorld(overrides: Partial<CollisionLevelScope> = {}): CollisionWorld {
  const world = createCollisionWorld();
  world.requireCell(southEdgeChunk.cellId, southEdgeChunk.ownership);
  world.setLevelScope(levelScope(overrides));
  return world;
}

function makeResident(world: CollisionWorld, cellId: string, tileId: string): void {
  world.addCell(cellId, emptyCell(cellId, tileId));
  if (world.collisionTile(tileId) === null) world.setCollisionTile(emptyTile(tileId));
}

const localPlayerId = "local-player";
const moveFrom = (x: number, y: number): WorldEvent => ({
  type: "move", entityId: localPlayerId, origin: { x, y, z: 0 }, destination: { x, y: y + 400, z: 0 }, moveType: 0, speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 },
  collision: { radius: 9, height: syntheticPawnHalfHeight },
});

function presentedPawnFrames(world: CollisionWorld, origin: { readonly x: number; readonly y: number }, frameCount: number) {
  const presenter = createMovementPresenter({ collisionWorld: world, rules: pawnRules, reportIntent: () => {},
    validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: true, runStart: npcRunsFromFirstTick, flies: false }) });
  presenter.applyEvent(moveFrom(origin.x, origin.y));
  return Array.from({ length: frameCount }, () => {
    presenter.advance(1 / 60);
    return presenter.inspection().pawns.find(pawn => pawn.entityId === localPlayerId)!;
  });
}

const presentedPawnAfterFrames = (world: CollisionWorld, origin: { readonly x: number; readonly y: number }, frameCount: number) =>
  presentedPawnFrames(world, origin, frameCount).at(-1)!;

describe("terrain window readiness of the pawn floor probe (plan 25 Step 1)", () => {
  it("holds cell-not-resident for a required cell of an admitted tile until the cell is resident", () => {
    const world = scopedWorld();
    expect(world.collisionReadiness(insideSouthEdgeChunk)).toBe("cell-not-resident");
    makeResident(world, southEdgeChunk.cellId, mainTileId);
    expect(world.collisionReadiness(insideSouthEdgeChunk)).toBe("ready");
  });

  it("holds terrain-window-neighbour-pending for a requested tile that is not admitted yet", () => {
    expect(scopedWorld({ pendingTileIds: [westTileId] }).collisionReadiness(insideWestTile)).toBe(`terrain-window-neighbour-pending:${westTileId}`);
  });

  it("names terrain-window-neighbour-unavailable for a requested tile that failed or is absent from the catalog and lets the pawn fall, as the window stays put (SM-2 R9)", () => {
    const world = scopedWorld({ pendingTileIds: [westTileId], unavailableTileIds: [westTileId] });
    expect(world.collisionReadiness(insideWestTile)).toBe(`terrain-window-neighbour-unavailable:${westTileId}`);
    expect(presentedPawnAfterFrames(world, insideWestTile, 3)).toMatchObject({ heldReason: null, mode: "falling",
      readiness: `terrain-window-neighbour-unavailable:${westTileId}` });
  });

  it("names terrain-window-neighbour-detached for an evicted or purged tile and lets the pawn fall instead of holding it", () => {
    const world = scopedWorld({ detachedTileIds: [westTileId] });
    expect(world.collisionReadiness(insideWestTile)).toBe(`terrain-window-neighbour-detached:${westTileId}`);
    expect(world.inspection().gaps).toContain(`terrain-window-neighbour-detached:${westTileId}`);
    expect(presentedPawnAfterFrames(world, insideWestTile, 3)).toMatchObject({ heldReason: null, mode: "falling",
      readiness: `terrain-window-neighbour-detached:${westTileId}` });
  });

  it("holds terrain-window-cell-not-required for an admitted tile's cell outside the residency ring", () => {
    const world = scopedWorld();
    expect(world.collisionReadiness({ x: -150000, y: 95000 })).toBe(`terrain-window-cell-not-required:${westOfSouthEdgeChunk.cellId}`);
    expect(presentedPawnAfterFrames(world, { x: -150000, y: 95000 }, 3)).toMatchObject({ heldReason: `terrain-window-cell-not-required:${westOfSouthEdgeChunk.cellId}` });
  });

  it("is ready on a tile whose TerrainInfo lies outside it once that tile's BSP is resident (chunk-ownership-outside-tile)", () => {
    const world = scopedWorld();
    expect(world.collisionReadiness(pastMisplacedBorder)).toBe("cell-not-resident");
    world.requireCell(misplacedChunk.cellId, null);
    makeResident(world, misplacedChunk.cellId, misplacedTileId);
    expect(world.collisionReadiness(pastMisplacedBorder)).toBe("ready");
    expect(world.collisionReadiness(deepInMisplacedTile)).toBe("ready");
  });

  it("does not hold a pawn that falls past Y 98304 from 15_20 into 15_21 with the 15_21 BSP resident, and records its floor miss in the window", () => {
    const world = scopedWorld();
    makeResident(world, southEdgeChunk.cellId, mainTileId);
    world.requireCell(misplacedChunk.cellId, null);
    makeResident(world, misplacedChunk.cellId, misplacedTileId);
    const frames = presentedPawnFrames(world, { x: -140000, y: 98250 }, 90);
    expect(frames[0]).toMatchObject({ mode: "falling", lastFloorMiss: { terrainWindowOrigin: world.terrainWindowPlacement()!.origin } });
    expect(frames[0]!.lastFloorMiss!.location.y).toBeGreaterThan(98176);
    expect(frames.map(pawn => pawn.heldReason)).toEqual(frames.map(() => null));
    expect(frames.at(-1)).toMatchObject({ mode: "falling", readiness: "ready" });
    expect(frames.at(-1)!.location.y).toBeGreaterThan(98304);
  });
});
