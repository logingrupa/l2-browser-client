import { afterEach, describe, expect, it, vi } from "vitest";
import { tileTerrainGridFromProbeCell, type TileTerrainGrid } from "../../src/scene/world/nativeTileChunkFootprints";
import { readTileChunkManifests } from "../../src/scene/world/nativeTileChunkContents";
import type { NativeTileChunkManifest } from "../../src/scene/world/nativeTileChunkManifest";
import { readNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { loadChunkCollisionCell } from "../../src/scene/world/movement/loadCollisionCells";
import { readResidencyTile } from "../../src/scene/world/nativeTileResidencyTiles";

vi.mock("../../src/scene/world/nativeTileManifest", () => ({ readNativeTileManifest: vi.fn() }));
vi.mock("../../src/scene/world/nativeTileChunkContents", () => ({ readTileChunkManifests: vi.fn() }));
vi.mock("../../src/scene/world/movement/loadCollisionCells", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/movement/loadCollisionCells")>(), loadChunkCollisionCell: vi.fn(async () => ({})),
}));
vi.mock("../../src/scene/world/nativeTileChunkFootprints", async importOriginal => ({
  ...await importOriginal<typeof import("../../src/scene/world/nativeTileChunkFootprints")>(), tileTerrainGridFromProbeCell: vi.fn(),
}));

const tileId = "20_20", sectorsPerChunkEdge = 4;
const gridAt = (locationX: number): TileTerrainGrid =>
  ({ locationX, locationY: 81920, scaleX: 128, scaleY: 128, heightmapWidth: 256, heightmapHeight: 256, quadsPerSector: 16, chunkEdgeSourceUnits: 8192 });
const chunkManifest = (column: number): NativeTileChunkManifest => ({ chunkId: `chunk-${column}-0`, collision: { file: "collision.bin" },
  sectorRange: { firstColumn: column * sectorsPerChunkEdge, lastColumn: (column + 1) * sectorsPerChunkEdge - 1, firstRow: 0, lastRow: sectorsPerChunkEdge - 1 } }) as unknown as NativeTileChunkManifest;

async function residencyTileOnGrid(grid: TileTerrainGrid, extraResources: readonly object[] = []) {
  vi.mocked(readNativeTileManifest).mockResolvedValue({ manifest: { tileId, resources: [{ kind: "native-tile-collision" }, ...extraResources] },
    manifestSha256: "a".repeat(64) } as never);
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
  });

  it("drops the ownership of a chunk whose rectangle crosses into the next tile and names chunk-ownership-outside-tile for the tile", async () => {
    const tile = await residencyTileOnGrid(gridAt(16384 + 128));
    expect(tile.residencyChunks.map(chunk => [chunk.chunkId, chunk.ownership === null])).toEqual([["chunk-0-0", false], ["chunk-3-0", true]]);
    expect(tile.ownershipGap).toBe(`chunk-ownership-outside-tile:${tileId}`);
  });

  it("hands the collision trees the tile manifest pins to the probe chunk collision load", async () => {
    const treeSha256 = "ef".repeat(32);
    const tile = await residencyTileOnGrid(gridAt(16384), [{ kind: "collision-tree", manifestSha256: treeSha256 }]);
    expect([...tile.pinnedCollisionTrees]).toEqual([treeSha256]);
    expect(vi.mocked(loadChunkCollisionCell).mock.calls[0]?.slice(0, 2)).toEqual([chunkManifest(0), tile.pinnedCollisionTrees]);
  });
});
