import { afterEach, describe, expect, it, vi } from "vitest";
import { residencyFootprintFromSource, tileTerrainGridFromProbeCell, type TileTerrainGrid } from "../../src/scene/world/nativeTileChunkFootprints";
import { readTileChunkManifests } from "../../src/scene/world/nativeTileChunkContents";
import type { NativeTileChunkManifest } from "../../src/scene/world/nativeTileChunkManifest";
import { readNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { readResidencyTile } from "../../src/scene/world/nativeTileResidencyTiles";
import { seamlessTileSourceRectangle } from "../../src/shared/seamlessMapIndex";

vi.mock("../../src/scene/world/nativeTileManifest", () => ({ readNativeTileManifest: vi.fn() }));
vi.mock("../../src/scene/world/nativeTileChunkContents", () => ({ readTileChunkManifests: vi.fn() }));
vi.mock("../../src/scene/world/movement/loadCollisionCells", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/movement/loadCollisionCells")>(),
  loadChunkCollisionCell: vi.fn(async () => ({ terrain: { location: [16384, 81920, 160.65126037597656], terrainScale: [128, 128, 76], heightmapWidth: 256, heightmapHeight: 256 } })),
}));
vi.mock("../../src/scene/world/nativeTileChunkFootprints", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/nativeTileChunkFootprints")>(), tileTerrainGridFromProbeCell: vi.fn(),
}));

const tileId = "20_20", sectorsPerChunkEdge = 4;
const gridAt = (locationX: number): TileTerrainGrid =>
  ({ locationX, locationY: 81920, scaleX: 128, scaleY: 128, heightmapWidth: 256, heightmapHeight: 256, quadsPerSector: 16, chunkEdgeSourceUnits: 8192 });
const chunkManifest = (column: number): NativeTileChunkManifest => ({ chunkId: `chunk-${column}-0`, collision: { file: "collision.bin" }, models: [],
  sectorRange: { firstColumn: column * sectorsPerChunkEdge, lastColumn: (column + 1) * sectorsPerChunkEdge - 1, firstRow: 0, lastRow: sectorsPerChunkEdge - 1 } }) as unknown as NativeTileChunkManifest;

async function residencyTileOnGrid(grid: TileTerrainGrid) {
  vi.mocked(readNativeTileManifest).mockResolvedValue({ manifest: { tileId, resources: [{ kind: "native-tile-collision" }] }, manifestSha256: "a".repeat(64) } as never);
  vi.mocked(readTileChunkManifests).mockResolvedValue([chunkManifest(0), chunkManifest(3)]);
  vi.mocked(tileTerrainGridFromProbeCell).mockReturnValue(grid);
  return (await readResidencyTile(tileId, new AbortController().signal))!;
}

describe("residency tile chunk ownership (DB-28)", () => {
  afterEach(() => { vi.clearAllMocks(); });

  it("keeps every ownership rectangle and names no gap when each chunk lies in its tile", async () => {
    const tile = await residencyTileOnGrid(gridAt(16384));
    expect(tile.residencyChunks.map(chunk => chunk.ownership)).toEqual([
      { minimumX: 0, minimumY: 65536, maximumX: 8192, maximumY: 73728 }, { minimumX: 24576, minimumY: 65536, maximumX: 32768, maximumY: 73728 }]);
    expect(tile.ownershipGap).toBeNull();
    expect(tile.terrainPlacement).toEqual({ location: [16384, 81920, 160.65126037597656], terrainScale: [128, 128, 76], heightmapWidth: 256, heightmapHeight: 256 });
  });

  it("drops the ownership of a chunk whose rectangle crosses into the next tile and names chunk-ownership-outside-tile for the tile", async () => {
    const tile = await residencyTileOnGrid(gridAt(16384 + 128));
    expect(tile.residencyChunks.map(chunk => [chunk.chunkId, chunk.ownership === null])).toEqual([["chunk-0-0", false], ["chunk-3-0", true]]);
    expect(tile.ownershipGap).toBe(`chunk-ownership-outside-tile:${tileId}`);
  });

  it("keeps a chunk that owns nothing in the ring wherever the focus stands in its tile, so a pawn deep in 15_21 keeps that tile's BSP", async () => {
    const tile = await residencyTileOnGrid(gridAt(16384 + 128));
    expect(seamlessTileSourceRectangle(tileId)).toEqual({ minimumX: 0, minimumY: 65536, maximumX: 32768, maximumY: 98304 });
    const footprintOf = (chunkId: string) => tile.residencyChunks.find(chunk => chunk.chunkId === chunkId)!.footprint;
    expect(footprintOf("chunk-0-0")).toEqual(residencyFootprintFromSource(tile.expectedSourceFootprints.get("chunk-0-0")!));
    expect(footprintOf("chunk-3-0")).toEqual(residencyFootprintFromSource({ minimumX: 0, minimumY: 65536, maximumX: 32768, maximumY: 98304 }));
  });
});
