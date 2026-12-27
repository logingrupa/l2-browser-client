import { describe, expect, it } from "vitest";
import type { CollisionCell, CollisionTile } from "../../src/scene/world/movement/core/collisionCell";
import { createCollisionWorld, singleTileLevelScope, type CollisionLevelScope, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { tileSeamNamedGaps } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { residentPrimitives, type ResidentPrimitive, type ResidentTraceCoverage } from "../../src/scene/world/movement/core/residentPrimitives";
import { collisionTileArrays, committedMovementRules, mixedChunkArrays, wallTreeArrays } from "../fixtures/movement/movementCollisionFixtures";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { float32BitsOf, float32OfBits } from "../support/db27Fixtures";
import { db28Movement } from "../support/db28Fixtures";

const rules = committedMovementRules();
const mainTileId = "20_20", attachedTileId = "21_20", tableOnlyTileId = "20_21";
const tileIdOfHandle = new Map([[db28Movement.handles["20_20Main"], mainTileId], [db28Movement.handles["21_20Attached"], attachedTileId],
  [db28Movement.handles["20_21TableOnly"], tableOnlyTileId]]);

interface ResidentTileParts {
  readonly cell: CollisionCell;
  readonly tile: CollisionTile;
}

const partsByTileId = new Map<string, ResidentTileParts>([mainTileId, attachedTileId, tableOnlyTileId].map(tileId => [tileId, {
  cell: decodeNativeTileCollisionCell(readCollisionFixturePayload(mixedChunkArrays()), { cellId: `${tileId}/chunk-0-0`, tileId }),
  tile: decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays(wallTreeArrays())), tileId),
}]));

const fixtureTerrain = partsByTileId.get(mainTileId)!.cell.terrain!;
const scopeWithAttached = (ownerTileId: string): CollisionLevelScope => ({
  ...singleTileLevelScope(ownerTileId, fixtureTerrain, { x: fixtureTerrain.location[0], y: fixtureTerrain.location[1] }, []), attachedTileIds: [attachedTileId],
});

function worldOf(tileIds: readonly string[]): CollisionWorld {
  const world = createCollisionWorld();
  for (const tileId of tileIds) {
    const { cell, tile } = partsByTileId.get(tileId)!;
    world.requireCell(cell.cellId, null);
    world.addCell(cell.cellId, cell);
    world.setCollisionTile(tile);
  }
  return world;
}

const cachedSources = new Set(["bsp-collision-tree", "static-mesh-slots", "terrain-heightmap"]);
const cachedPrimitives = (world: CollisionWorld, coverage: ResidentTraceCoverage, source: string): readonly ResidentPrimitive[] =>
  residentPrimitives(world, {}, rules, coverage).filter(primitive => primitive.source === source && cachedSources.has(source));

describe("DB-28 walk across X 32768: trace coverage by level (movement.json)", () => {
  const world = worldOf([mainTileId, attachedTileId, tableOnlyTileId]);
  world.setLevelScope(scopeWithAttached(tileIdOfHandle.get(db28Movement.afterAcceptedStep.XLevel)!));

  it("lands the one-unit step exactly on 32768 and keeps the owning level at main 20_20", () => {
    const { before, afterAcceptedStep, deltaXBits } = db28Movement;
    expect(float32BitsOf(Math.fround(float32OfBits(before.xBits) + float32OfBits(deltaXBits)))).toBe(afterAcceptedStep.xBits);
    expect([tileIdOfHandle.get(before.XLevel), tileIdOfHandle.get(afterAcceptedStep.XLevel)]).toEqual([mainTileId, mainTileId]);
    expect(world.levelScope()).toMatchObject({ ownerTileId: mainTileId, attachedTileIds: [attachedTileId] });
  });

  it("traces the BSP and actor hash primitives of main and attached in a line check and never the table-only 20_21", () => {
    expect(db28Movement.noHitCallbacks.map(callback => callback.kind)).toEqual(["BSP", "BSP", "terrain", "hash", "hash"]);
    const mainAndAttached = worldOf([mainTileId, attachedTileId]);
    for (const source of ["bsp-collision-tree", "static-mesh-slots"]) {
      expect(cachedPrimitives(world, "line", source), source).toEqual(cachedPrimitives(mainAndAttached, "line", source));
      expect(cachedPrimitives(world, "line", source), source).toHaveLength(2);
    }
    expect(residentPrimitives(world, {}, rules, "line").filter(primitive => primitive.source === "static-slot-enable-collision")).toHaveLength(2);
  });

  it("traces the owner level only in a point check, as MultiPointCheck has no attached loop", () => {
    const ownerOnly = worldOf([mainTileId]);
    for (const source of ["bsp-collision-tree", "static-mesh-slots"]) {
      expect(cachedPrimitives(world, "point", source), source).toEqual(cachedPrimitives(ownerOnly, "point", source));
      expect(cachedPrimitives(world, "point", source), source).toHaveLength(1);
    }
  });

  it("traces one terrain window on the owner's TerrainInfo in line and point checks and names the tile seam gaps (SM-1 R1)", () => {
    for (const coverage of ["line", "point"] as const) expect(cachedPrimitives(world, coverage, "terrain-heightmap"), coverage).toHaveLength(1);
    expect(world.inspection().gaps).toEqual([...tileSeamNamedGaps]);
  });

  it("decodes a draw-rejected author-slot static into the tile's cross-tile statics and traces it with its author level's scope", () => {
    const placementArrays = mixedChunkArrays().filter(array => array.name.startsWith("SMSH.") || array.name.startsWith("PLAC."));
    const tileArrays = [...collisionTileArrays(wallTreeArrays()).filter(array => !array.name.startsWith("SMSH.") && !array.name.startsWith("PLAC.")), ...placementArrays];
    const authorTile = decodeNativeTileCollision(readCollisionFixturePayload(tileArrays), attachedTileId);
    expect(authorTile.crossTileStatics.placements.map(placement => placement.exportIndex)).toEqual([512, 513]);
    const scoped = createCollisionWorld();
    for (const tileId of [mainTileId, attachedTileId]) {
      const { cell } = partsByTileId.get(tileId)!;
      scoped.requireCell(cell.cellId, null);
      scoped.addCell(cell.cellId, cell);
      scoped.setCollisionTile(tileId === attachedTileId ? authorTile : partsByTileId.get(tileId)!.tile);
    }
    scoped.setLevelScope(scopeWithAttached(mainTileId));
    const slotCount = (coverage: ResidentTraceCoverage) => residentPrimitives(scoped, {}, rules, coverage).filter(primitive => primitive.source === "static-mesh-slots").length;
    expect([slotCount("line"), slotCount("point")]).toEqual([3, 1]);
    const crossTileHit = residentPrimitives(scoped, {}, rules, "line").map(primitive => primitive.overlappedBy({ x: 1500 + 128, y: -2500 + 128, z: 40 }, { x: 1, y: 1, z: 1 }))
      .find(primitive => primitive?.kind === "cross-tile-static");
    expect(crossTileHit).toEqual({ kind: "cross-tile-static", tileId: attachedTileId, placementIndex: 0, exportIndex: 512 });
  });

  it("traces every resident tile without a level scope", () => {
    const unscoped = worldOf([mainTileId, attachedTileId, tableOnlyTileId]);
    for (const coverage of ["line", "point"] as const) expect(cachedPrimitives(unscoped, coverage, "bsp-collision-tree"), coverage).toHaveLength(3);
  });
});
