import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { describe, expect, it } from "vitest";
import { chunkOwnsPosition } from "../../src/scene/world/movement/core/collisionCellOwnership";
import { createCollisionWorld, singleTileLevelScope } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { anchorOnChunkFloor, tileAnchorOutsideChunkFootprints } from "../../src/scene/world/nativeTileChunkContents";
import { chunkOwnershipRectangle, chunkSourceFootprint, ownershipLiesInTile, type TileTerrainGrid } from "../../src/scene/world/nativeTileChunkFootprints";
import type { NativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { seamlessTileIdOf } from "../../src/shared/seamlessMapIndex";
import { collisionChunkFixtureArrays, readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";
import { float32OfBits } from "../support/db27Fixtures";

const tileEdge = 32768, chunksPerTileEdge = 4, sectorsPerChunkEdge = 4;
const mainTerrain2020 = { location: [16384, 81920, 160.65126037597656], terrainScale: [128, 128, 76], heightmapWidth: 256, heightmapHeight: 256 } as const;
const gridOfTile = (locationX: number, locationY: number): TileTerrainGrid =>
  ({ locationX, locationY, scaleX: 128, scaleY: 128, heightmapWidth: 256, heightmapHeight: 256, quadsPerSector: 16, chunkEdgeSourceUnits: 8192 });
const tileGrids: Readonly<Record<string, TileTerrainGrid>> = {
  "20_20": gridOfTile(16384, 81920), "21_20": gridOfTile(16384 + tileEdge, 81920), "20_21": gridOfTile(16384, 81920 + tileEdge),
};
const sectorRangeOf = (column: number, row: number) => ({ firstColumn: column * sectorsPerChunkEdge, lastColumn: (column + 1) * sectorsPerChunkEdge - 1,
  firstRow: row * sectorsPerChunkEdge, lastRow: (row + 1) * sectorsPerChunkEdge - 1 });
const chunks = Object.entries(tileGrids).flatMap(([tileId, grid]) => Array.from({ length: chunksPerTileEdge * chunksPerTileEdge }, (_, index) => {
  const column = index % chunksPerTileEdge, row = Math.floor(index / chunksPerTileEdge), chunkId = `chunk-${column}-${row}`;
  return { tileId, chunkId, cellId: `${tileId}/${chunkId}`, ownership: chunkOwnershipRectangle(grid, sectorRangeOf(column, row)) };
}));
const owningCellIds = (x: number, y: number) => chunks.filter(chunk => chunkOwnsPosition(chunk.ownership, x, y)).map(chunk => chunk.cellId);

describe("chunk ownership of the 128 UU edge strip (DB-28)", () => {
  it("extends the edge chunk rectangle to the tile edge on sector boundaries, while the decoded footprint stops at the last heightmap vertex", () => {
    const grid = tileGrids["20_20"]!;
    expect(chunkSourceFootprint(grid, sectorRangeOf(3, 3))).toEqual({ minimumX: 24576, minimumY: 90112, maximumX: 32640, maximumY: 98176 });
    expect(chunkOwnershipRectangle(grid, sectorRangeOf(3, 3))).toEqual({ minimumX: 24576, minimumY: 90112, maximumX: 32768, maximumY: 98304 });
    expect(chunkOwnershipRectangle(grid, sectorRangeOf(0, 0))).toEqual({ minimumX: 0, minimumY: 65536, maximumX: 8192, maximumY: 73728 });
    for (const chunk of chunks) expect(ownershipLiesInTile(chunk.tileId, chunk.ownership), chunk.cellId).toBe(true);
    expect(ownershipLiesInTile("15_21", chunks[0]!.ownership)).toBe(false);
  });

  it("gives every X of the 20_20 east strip to the 20_20 edge chunk and X 32768 to 21_20 column 0, exactly one owner each, as GetSWMapXY does", () => {
    for (const x of [32640, 32640.5, 32704, 32767, float32OfBits("0x46ffffff")]) {
      expect(owningCellIds(x, 81920), String(x)).toEqual(["20_20/chunk-3-2"]);
      expect(seamlessTileIdOf(x, 81920)).toBe("20_20");
    }
    for (const x of [32767.99999, 32768]) {
      expect(owningCellIds(x, 81920), String(x)).toEqual(["21_20/chunk-0-2"]);
      expect(seamlessTileIdOf(x, 81920)).toBe("21_20");
    }
    expect(owningCellIds(-0.5, 81920)).toEqual(["20_20/chunk-0-2"]);
  });

  it("gives the 20_20 north strip Y 98176 to 98303.x to the 20_20 edge row and Y 98304 to 20_21 row 0", () => {
    for (const y of [98176, 98176.5, 98240, 98303, float32OfBits("0x47bfffff")]) expect(owningCellIds(16384, y), String(y)).toEqual(["20_20/chunk-2-3"]);
    for (const y of [98303.999, 98304]) expect(owningCellIds(16384, y), String(y)).toEqual(["20_21/chunk-2-0"]);
  });

  it("reports the pawn ready in the strip once the edge chunk cell is resident", () => {
    const world = createCollisionWorld(), edge = chunks.find(chunk => chunk.cellId === "20_20/chunk-3-2")!;
    world.requireCell(edge.cellId, edge.ownership);
    world.setLevelScope(singleTileLevelScope("20_20", mainTerrain2020, { x: 16384, y: 81920 }, [edge]));
    expect(world.collisionReadiness({ x: 32704, y: 81920 })).toBe("cell-not-resident");
    world.addCell(edge.cellId, decodeNativeTileCollisionCell(readCollisionFixturePayload(collisionChunkFixtureArrays()), { cellId: edge.cellId, tileId: "20_20" }));
    expect(world.collisionReadiness({ x: 32704, y: 81920 })).toBe("ready");
    expect(world.collisionReadiness({ x: float32OfBits("0x46ffffff"), y: 81920 })).toBe("ready");
    expect(world.collisionReadiness({ x: 32768, y: 81920 })).toBe("no-collision-cell");
  });

  it("anchors a PlayerStart at X 32700 in the 20_20 edge chunk instead of refusing it", () => {
    const manifest = { anchor: { location: [32700, 81920, 200] } } as unknown as NativeTileManifest;
    const floor = { position: new Vector3(327, 0, 819.2), primitiveKind: "terrain" as const };
    const placement = anchorOnChunkFloor(chunks.filter(chunk => chunk.tileId === "20_20"), manifest, new Vector3(327, 2, 819.2), () => floor);
    expect(placement.chunk.cellId).toBe("20_20/chunk-3-2");
    expect(() => anchorOnChunkFloor(chunks.filter(chunk => chunk.tileId === "21_20"), manifest, new Vector3(327, 2, 819.2), () => floor))
      .toThrow(tileAnchorOutsideChunkFootprints);
  });
});
