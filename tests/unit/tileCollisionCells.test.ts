import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTileCollisionCells } from "../../src/runtime/tileCollisionCells";
import { createCollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { fixtureTileId } from "../support/nativeTileFixtureStore";
import { serveStairTileStore, servedStairPlacementIds } from "../support/servedStairTileStore";

afterEach(() => { vi.unstubAllGlobals(); });

describe("tile collision cell loading", () => {
  it("names chunks without collision or without a terrain footprint as gaps and makes the remaining cell and the tile BSP tree resident", async () => {
    serveStairTileStore(["absent", "without-terrain", "with-terrain"]);
    const world = createCollisionWorld();
    const load = await loadTileCollisionCells(world, fixtureTileId, new AbortController().signal);
    expect(load).toEqual({ tileId: fixtureTileId, residentCellIds: [`${fixtureTileId}/chunk-0-2`], chunkGaps: [
      { chunkId: "chunk-0-0", reason: "chunk-collision-resource-absent" }, { chunkId: "chunk-0-1", reason: "collision-cell-terrain-absent" }],
      placementIdByExportIndex: servedStairPlacementIds(3) });
    expect(world.inspection()).toMatchObject({ requiredCellCount: 1, residentCellCount: 1, missingCellIds: [] });
    expect(world.residentCells().map(cell => cell.cellId)).toEqual([`${fixtureTileId}/chunk-0-2`]);
    expect(world.collisionTile(fixtureTileId)).toMatchObject({ bspTree: { nodeCount: 3 }, volumes: [{ exportIndex: 417 }] });
  });

  it("leaves the tile BSP tree out when no chunk cell has a terrain footprint", async () => {
    serveStairTileStore(["absent", "without-terrain"]);
    const world = createCollisionWorld();
    const load = await loadTileCollisionCells(world, fixtureTileId, new AbortController().signal);
    expect(load.residentCellIds).toEqual([]);
    expect(load.chunkGaps.map(gap => gap.reason)).toEqual(["chunk-collision-resource-absent", "collision-cell-terrain-absent"]);
    expect(world.inspection()).toMatchObject({ requiredCellCount: 0, residentCellCount: 0 });
    expect(world.collisionTile(fixtureTileId)).toBeNull();
  });

  it("refuses a tile the served catalog does not list and a tile manifest that pins no tile collision resource", async () => {
    serveStairTileStore(["with-terrain"]);
    await expect(loadTileCollisionCells(createCollisionWorld(), "20_20", new AbortController().signal))
      .rejects.toThrow("Tile 20_20 collision: the served catalog lists no tile record.");
    vi.unstubAllGlobals();
    serveStairTileStore(["with-terrain"], { pinsTileCollision: false });
    await expect(loadTileCollisionCells(createCollisionWorld(), fixtureTileId, new AbortController().signal))
      .rejects.toThrow(`Tile ${fixtureTileId} collision: the tile manifest pins no native-tile-collision resource.`);
  });
});
