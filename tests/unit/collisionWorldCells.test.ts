import { describe, expect, it } from "vitest";
import type { CollisionCell } from "../../src/scene/world/movement/core/collisionCell";
import type { ChunkOwnershipRectangle } from "../../src/scene/world/movement/core/collisionCellOwnership";
import {
  CollisionWorldError, createCollisionWorld, enclosingPointBounds, singleTileLevelScope, type CollisionWorld,
} from "../../src/scene/world/movement/core/collisionWorld";
import { terrainWindowBorderQuadEdgeBitUnservedGap, tileSeamNamedGaps } from "../../src/scene/world/movement/core/terrainWindowPlacement";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import {
  collisionChunkFixtureArrays, collisionTileFixtureArrays, readCollisionFixturePayload, replaceFixtureArray,
} from "../support/nativeTileCollisionFixture";
import { collisionWorldFromFixtures, subtractiveHallSpan, subtractiveHallTreeArrays } from "../fixtures/movement/movementCollisionFixtures";

const firstCellId = "20_21/chunk-0-0";
const firstFootprint: ChunkOwnershipRectangle = { minimumX: 0, minimumY: 0, maximumX: 4096, maximumY: 4096 };
const insideFirstCell = { x: 2048, y: 1024 };
const mainTerrain2020 = { location: [16384, 81920, 160.65126037597656], terrainScale: [128, 128, 76], heightmapWidth: 256, heightmapHeight: 256 } as const;
const centreChunk2020 = { cellId: "20_20/chunk-2-2", tileId: "20_20", ownership: { minimumX: 16384, minimumY: 81920, maximumX: 24576, maximumY: 90112 } };

const decodedCell = (cellId: string, tileId = "20_21"): CollisionCell =>
  decodeNativeTileCollisionCell(readCollisionFixturePayload(collisionChunkFixtureArrays()), { cellId, tileId });
const decodedTile = (tileId = "20_21") => decodeNativeTileCollision(readCollisionFixturePayload(collisionTileFixtureArrays()), tileId);

describe("collision world cells", () => {
  it("is not ready inside a required cell until the cell is added, and removing the cell drops its requirement", () => {
    const world = createCollisionWorld();
    expect(world.collisionReadiness(insideFirstCell)).toBe("no-collision-cell");
    world.requireCell(firstCellId, firstFootprint);
    expect(world.collisionReadiness(insideFirstCell)).toBe("cell-not-resident");
    expect(world.inspection()).toEqual({ requiredCellCount: 1, residentCellCount: 0, missingCellIds: [firstCellId], revision: 1, levelScope: null, gaps: [] });
    const cell = decodedCell(firstCellId);
    world.addCell(firstCellId, cell);
    expect(world.collisionReadiness(insideFirstCell)).toBe("ready");
    expect(world.residentCells()).toEqual([cell]);
    expect(world.inspection()).toEqual({ requiredCellCount: 1, residentCellCount: 1, missingCellIds: [], revision: 2, levelScope: null, gaps: [] });
    world.removeCell(firstCellId);
    expect(world.residentCells()).toEqual([]);
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 3, levelScope: null, gaps: [] });
    expect(world.collisionReadiness(insideFirstCell)).toBe("no-collision-cell");
    world.requireCell(firstCellId, firstFootprint);
    expect(world.collisionReadiness(insideFirstCell)).toBe("cell-not-resident");
    expect(world.inspection().revision).toBe(4);
  });

  it("is ready only inside a resident cell's half-open integer ownership and names a point outside every ownership as holding no collision cell", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, firstFootprint);
    world.addCell(firstCellId, decodedCell(firstCellId));
    expect(world.collisionReadiness({ x: 4095.5, y: 4095.5 })).toBe("ready");
    expect(world.collisionReadiness({ x: -0.5, y: 1024 })).toBe("ready");
    expect(world.collisionReadiness({ x: 4096, y: 1024 })).toBe("no-collision-cell");
    expect(world.collisionReadiness({ x: -1, y: 1024 })).toBe("no-collision-cell");
  });

  it("removes a required cell that never became resident in one revision", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, firstFootprint);
    world.removeCell(firstCellId);
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 2, levelScope: null, gaps: [] });
  });

  it("lists missing cell ids sorted and gives a shared edge to the cell whose ownership starts there", () => {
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
    expect(world.inspection()).toEqual({ requiredCellCount: 2, residentCellCount: 2, missingCellIds: [], revision: 4, levelScope: null, gaps: [] });
    expect(world.residentCells().map(cell => cell.cellId)).toEqual([firstCellId, eastCellId]);
    world.removeCell(firstCellId);
    expect(world.collisionReadiness(sharedEdge)).toBe("ready");
  });

  it("rounds a position to float32 and truncates it toward zero before the ownership test, as GetSWMapXY does", () => {
    const world = createCollisionWorld();
    world.requireCell(firstCellId, { minimumX: 24576, minimumY: 65536, maximumX: 32768, maximumY: 98304 });
    expect(world.collisionReadiness({ x: Math.fround(32767.998046875), y: 81920 })).toBe("cell-not-resident");
    expect(world.collisionReadiness({ x: 32767.99999, y: 81920 })).toBe("no-collision-cell");
    world.requireCell(firstCellId, { minimumX: 24576, minimumY: 65536, maximumX: 32768, maximumY: 98304 });
    expect(world.inspection().revision).toBe(1);
  });

  it("requires a cell that owns no position, and inside the level scope names an unrequired level cell instead of holding it as not resident", () => {
    const world = createCollisionWorld();
    world.requireCell("15_21/chunk-0-0", null);
    world.addCell("15_21/chunk-0-0", decodedCell("15_21/chunk-0-0", "15_21"));
    expect(world.collisionReadiness({ x: 16384, y: 81920 })).toBe("no-collision-cell");
    world.setLevelScope({ ...singleTileLevelScope("20_20", mainTerrain2020, { x: 16384, y: 81920 }, [centreChunk2020]), attachedTileIds: ["21_20"] });
    expect(world.collisionReadiness({ x: 16384, y: 81920 })).toBe("terrain-window-cell-not-required:20_20/chunk-2-2");
    expect(world.collisionReadiness({ x: 49152, y: 81920 })).toBe("no-collision-cell");
    expect(world.collisionReadiness({ x: 16384, y: 114688 })).toBe("no-collision-cell");
    expect(world.inspection()).toMatchObject({ levelScope: { ownerTileId: "20_20", attachedTileIds: ["21_20"] }, gaps: [...tileSeamNamedGaps] });
    expect(() => world.requireCell("15_21/chunk-0-0", firstFootprint)).toThrow(/already required with a different ownership/);
  });

  it("names the unserved window border edge turn gap for each resident edge cell whose payload predates the bits, and drops it with the cell", () => {
    const world = createCollisionWorld(), servedCellId = "20_21/chunk-1-1", predatingCellId = "20_21/chunk-0-1";
    const edgeChunkArrays = replaceFixtureArray(collisionChunkFixtureArrays(), "TERR.vertexRectangle", [2, 2, 2, 2]);
    const servedArrays = replaceFixtureArray(replaceFixtureArray(edgeChunkArrays, "TERR.lastColumnEdgeTurn", [0]), "TERR.lastRowEdgeTurn", [1, 0]);
    const predatingArrays = edgeChunkArrays.filter(array => array.name !== "TERR.lastColumnEdgeTurn" && array.name !== "TERR.lastRowEdgeTurn");
    for (const [cellId, arrays] of [[servedCellId, servedArrays], [predatingCellId, predatingArrays], [firstCellId, collisionChunkFixtureArrays()]] as const) {
      world.requireCell(cellId, null);
      world.addCell(cellId, decodeNativeTileCollisionCell(readCollisionFixturePayload(arrays), { cellId, tileId: "20_21" }));
    }
    expect(world.inspection().gaps).toEqual([`${terrainWindowBorderQuadEdgeBitUnservedGap}:${predatingCellId}`]);
    world.setLevelScope(singleTileLevelScope("20_20", mainTerrain2020, { x: 16384, y: 81920 }, [centreChunk2020]));
    expect(world.inspection().gaps).toEqual([...tileSeamNamedGaps, `${terrainWindowBorderQuadEdgeBitUnservedGap}:${predatingCellId}`]);
    world.removeCell(predatingCellId);
    expect(world.inspection().gaps).toEqual([...tileSeamNamedGaps]);
  });

  it.each([
    ["an empty cell id", (world: CollisionWorld) => world.requireCell("", firstFootprint), /requireCell needs a non-empty cell id/],
    ["a non-finite ownership", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, maximumX: Number.POSITIVE_INFINITY }),
      /cell 20_21\/chunk-0-0 ownership must hold integer source units/],
    ["a not-a-number ownership", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, minimumY: Number.NaN }),
      /cell 20_21\/chunk-0-0 ownership must hold integer source units/],
    ["a fractional ownership", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, maximumX: 4095.5 }),
      /cell 20_21\/chunk-0-0 ownership must hold integer source units/],
    ["an inverted ownership", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, minimumX: 5000 }),
      /cell 20_21\/chunk-0-0 ownership is empty or inverted/],
    ["an empty ownership", (world: CollisionWorld) => world.requireCell(firstCellId, { ...firstFootprint, maximumX: 0 }),
      /cell 20_21\/chunk-0-0 ownership is empty or inverted/],
    ["a second require with a different ownership", (world: CollisionWorld) => {
      world.requireCell(firstCellId, firstFootprint);
      world.requireCell(firstCellId, { ...firstFootprint, maximumY: 8192 });
    }, /cell 20_21\/chunk-0-0 is already required with a different ownership/],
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
    expect(world.inspection()).toEqual({ requiredCellCount: 0, residentCellCount: 0, missingCellIds: [], revision: 4, levelScope: null, gaps: [] });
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

  it("bounds the resident BSP points on every axis, minimum and maximum, and reports none without resident points", () => {
    const floorZ = -800, ceilingZ = 1000;
    const world = collisionWorldFromFixtures(collisionChunkFixtureArrays(), subtractiveHallTreeArrays(floorZ, ceilingZ));
    expect(world.bspPointBounds()).toEqual({
      minimum: { x: subtractiveHallSpan.minimumX, y: subtractiveHallSpan.minimumY, z: floorZ },
      maximum: { x: subtractiveHallSpan.maximumX, y: subtractiveHallSpan.maximumY, z: ceilingZ },
    });
    expect(createCollisionWorld().bspPointBounds()).toBeNull();
  });

  it("encloses point bounds by taking each axis extreme from whichever bounds holds it", () => {
    const first = { minimum: { x: -1, y: 5, z: -3 }, maximum: { x: 4, y: 9, z: 2 } };
    const second = { minimum: { x: 2, y: -6, z: 0 }, maximum: { x: 3, y: 12, z: 7 } };
    const third = { minimum: { x: 0, y: 0, z: -9 }, maximum: { x: 3, y: 1, z: 8 } };
    expect(enclosingPointBounds([first, second, third])).toEqual({ minimum: { x: -1, y: -6, z: -9 }, maximum: { x: 4, y: 12, z: 8 } });
    expect(enclosingPointBounds([second])).toEqual(second);
    expect(enclosingPointBounds([])).toBeNull();
  });
});
