import { describe, expect, it } from "vitest";
import type { CollisionCell } from "../../src/scene/world/movement/core/collisionCell";
import { CollisionWorldError, createCollisionWorld, type CollisionCellFootprint, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { collisionChunkFixtureArrays, collisionTileFixtureArrays, readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";

const firstCellId = "20_21/chunk-0-0";
const firstFootprint: CollisionCellFootprint = { minimumX: 0, minimumY: 0, maximumX: 4096, maximumY: 4096 };
const insideFirstCell = { x: 2048, y: 1024 };

const decodedCell = (cellId: string, tileId = "20_21"): CollisionCell =>
  decodeNativeTileCollisionCell(readCollisionFixturePayload(collisionChunkFixtureArrays()), { cellId, tileId });
const decodedTile = (tileId = "20_21") => decodeNativeTileCollision(readCollisionFixturePayload(collisionTileFixtureArrays()), tileId);

describe("collision world cells", () => {
  it("is not ready inside a required cell until the cell is added, and removing the cell drops its requirement", () => {
    const world = createCollisionWorld();
    expect(world.collisionReadiness(insideFirstCell)).toBe("no-collision-cell");
    world.requireCell(firstCellId, firstFootprint);
    expect(world.collisionReadiness(insideFirstCell)).toBe("cell-not-resident");
    expect(world.inspection()).toEqual({ requiredCellCount: 1, residentCellCount: 0, missingCellIds: [firstCellId], revision: 1 });
    const cell = decodedCell(firstCellId);
    world.addCell(firstCellId, cell);
    expect(world.collisionReadiness(insideFirstCell)).toBe("ready");
    expect(world.residentCells()).toEqual([cell]);
    expect(world.inspection()).toEqual({ requiredCellCount: 1, residentCellCount: 1, missingCellIds: [], revision: 2 });
    world.removeCell(firstCellId);
    expect(world.residentCells()).toEqual([]);
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 3 });
    expect(world.collisionReadiness(insideFirstCell)).toBe("no-collision-cell");
    world.requireCell(firstCellId, firstFootprint);
    expect(world.collisionReadiness(insideFirstCell)).toBe("cell-not-resident");
    expect(world.inspection().revision).toBe(4);
  });

  it("is ready only inside a resident cell footprint and names a point outside every footprint as holding no collision cell", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, firstFootprint);
    world.addCell(firstCellId, decodedCell(firstCellId));
    expect(world.collisionReadiness({ x: 4096, y: 4096 })).toBe("ready");
    expect(world.collisionReadiness({ x: 4097, y: 1024 })).toBe("no-collision-cell");
    expect(world.collisionReadiness({ x: -1, y: 1024 })).toBe("no-collision-cell");
  });

  it("removes a required cell that never became resident in one revision", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, firstFootprint);
    world.removeCell(firstCellId);
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 2 });
  });

  it("lists missing cell ids sorted and holds a shared footprint edge not ready until both cells are added", () => {
    const world = createCollisionWorld(), eastCellId = "20_21/chunk-1-0";
    world.requireCell(eastCellId, { minimumX: 4096, minimumY: 0, maximumX: 8192, maximumY: 4096 });
    world.requireCell(firstCellId, firstFootprint);
    expect(world.inspection().missingCellIds).toEqual([firstCellId, eastCellId]);
    const sharedEdge = { x: 4096, y: 2048 };
    world.addCell(firstCellId, decodedCell(firstCellId));
    expect(world.collisionReadiness(sharedEdge)).toBe("cell-not-resident");
    expect(world.collisionReadiness(insideFirstCell)).toBe("ready");
    world.addCell(eastCellId, decodedCell(eastCellId));
    expect(world.collisionReadiness(sharedEdge)).toBe("ready");
    expect(world.inspection()).toEqual({ requiredCellCount: 2, residentCellCount: 2, missingCellIds: [], revision: 4 });
    expect(world.residentCells().map(cell => cell.cellId)).toEqual([firstCellId, eastCellId]);
  });

  it("compares positions and footprints as float32 source units", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, { minimumX: 0, minimumY: 0, maximumX: 0.1, maximumY: 0.1 });
    expect(world.collisionReadiness({ x: Math.fround(0.1), y: 0 })).toBe("cell-not-resident");
    world.requireCell(firstCellId, { minimumX: 0, minimumY: 0, maximumX: Math.fround(0.1), maximumY: Math.fround(0.1) });
    expect(world.inspection().revision).toBe(1);
  });

  it.each([
    ["an empty cell id", (world: CollisionWorld) => world.requireCell("", firstFootprint), /requireCell needs a non-empty cell id/],
    ["a non-finite footprint", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, maximumX: Number.POSITIVE_INFINITY }),
      /cell 20_21\/chunk-0-0 footprint must hold finite source units/],
    ["a not-a-number footprint", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, minimumY: Number.NaN }),
      /cell 20_21\/chunk-0-0 footprint must hold finite source units/],
    ["an inverted footprint", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, minimumX: 5000 }),
      /cell 20_21\/chunk-0-0 footprint is inverted/],
    ["a second require with a different footprint", (world: CollisionWorld) => {
      world.requireCell(firstCellId, firstFootprint);
      world.requireCell(firstCellId, { ...firstFootprint, maximumY: 8192 });
    }, /cell 20_21\/chunk-0-0 is already required with a different footprint/],
    ["adding a cell that was never required", (world: CollisionWorld) => world.addCell(firstCellId, decodedCell(firstCellId)),
      /cell 20_21\/chunk-0-0 was never required/],
    ["adding a cell twice", (world: CollisionWorld) => {
      world.requireCell(firstCellId, firstFootprint);
      world.addCell(firstCellId, decodedCell(firstCellId));
      world.addCell(firstCellId, decodedCell(firstCellId));
    }, /cell 20_21\/chunk-0-0 is already resident/],
    ["adding a cell decoded for another id", (world: CollisionWorld) => {
      world.requireCell(firstCellId, firstFootprint);
      world.addCell(firstCellId, decodedCell("20_21/chunk-9-9"));
    }, /cell 20_21\/chunk-0-0 was given the decoded cell 20_21\/chunk-9-9/],
    ["removing an unknown cell", (world: CollisionWorld) => world.removeCell(firstCellId), /cell 20_21\/chunk-0-0 is not known/],
    ["a collision tile with no resident cell", (world: CollisionWorld) => world.setCollisionTile(decodedTile()),
      /tile 20_21 has no resident cell to hold its collision tile/],
    ["a second collision tile for one tile", (world: CollisionWorld) => {
      world.requireCell(firstCellId, firstFootprint);
      world.addCell(firstCellId, decodedCell(firstCellId));
      world.setCollisionTile(decodedTile());
      world.setCollisionTile(decodedTile());
    }, /tile 20_21 already holds its collision tile/],
    ["a non-finite readiness position", (world: CollisionWorld) => world.collisionReadiness({ x: Number.NaN, y: 0 }), /collisionReadiness needs a finite source-unit position/],
  ])("throws CollisionWorldError for %s", (_case, act, message) => {
    const world = createCollisionWorld();
    expect(() => act(world)).toThrow(CollisionWorldError);
    expect(() => act(createCollisionWorld())).toThrow(message);
  });

  it("clears every cell, requirement and collision tile in one revision", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, firstFootprint);
    world.addCell(firstCellId, decodedCell(firstCellId));
    world.setCollisionTile(decodedTile());
    world.clear();
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 4 });
    expect(world.collisionTile("20_21")).toBeNull();
    expect(world.residentTiles()).toEqual([]);
    world.clear();
    expect(world.inspection().revision).toBe(4);
  });

  it("keeps one collision tile per tile and releases it with the last resident cell of that tile", () => {
    const world = createCollisionWorld(), secondCellId = "20_21/chunk-0-1", tile = decodedTile();
    world.requireCell(firstCellId, firstFootprint);
    world.requireCell(secondCellId, { minimumX: 0, minimumY: 4096, maximumX: 4096, maximumY: 8192 });
    world.addCell(firstCellId, decodedCell(firstCellId));
    world.setCollisionTile(tile);
    world.addCell(secondCellId, decodedCell(secondCellId));
    expect(world.collisionTile("20_21")).toBe(tile);
    expect(world.residentTiles()).toEqual([tile]);
    world.removeCell(firstCellId);
    expect(world.collisionTile("20_21")).toBe(tile);
    world.removeCell(secondCellId);
    expect(world.collisionTile("20_21")).toBeNull();
    expect(world.inspection().revision).toBe(7);
  });
});
