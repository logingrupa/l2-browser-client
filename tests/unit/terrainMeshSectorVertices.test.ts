import { describe, expect, it } from "vitest";
import { terrainMeshSectorVertices, terrainSampleKeysUnstagedReason } from "../../src/scene/world/lighting/terrainMeshSectorVertices";

const sectorVertexCount = 289;
const sectorVertex = (sectorIndex: number, vertexIndex: number) => sectorIndex * sectorVertexCount + vertexIndex;

function meshMetadata(offset: readonly [number, number], quads: readonly [number, number], seamSampleKeys: readonly (readonly [number, number])[] = []) {
  return { gltf: { extras: { nativeSampleGrid: { offset: [...offset], quads: [...quads] }, seamSampleKeys: seamSampleKeys.map(key => [...key]) } } };
}

function ownersByVertex(keyed: ReturnType<typeof terrainMeshSectorVertices>): number[][] {
  if (keyed.status !== "keyed") throw new Error(keyed.reason);
  return Array.from({ length: keyed.ownerStarts.length - 1 }, (_, vertex) =>
    Array.from(keyed.ownerSectorVertices.subarray(keyed.ownerStarts[vertex]!, keyed.ownerStarts[vertex + 1]!)));
}

describe("terrainMeshSectorVertices", () => {
  it("gives an interior vertex the one sector whose quads touch it", () => {
    const owners = ownersByVertex(terrainMeshSectorVertices("inside", meshMetadata([66, 17], [2, 2]), 9));
    expect(owners[4]).toEqual([sectorVertex(20, 2 * 17 + 3)]);
    expect(owners.every(entry => entry.length === 1)).toBe(true);
  });

  it("gives a vertex on a sector border every sector of the mesh quads around it, in quad order", () => {
    const owners = ownersByVertex(terrainMeshSectorVertices("border", meshMetadata([63, 15], [2, 2]), 9));
    expect(owners[4]).toEqual([sectorVertex(3, 16 * 17 + 16), sectorVertex(4, 16 * 17), sectorVertex(19, 16), sectorVertex(20, 0)]);
    expect(owners[0]).toEqual([sectorVertex(3, 15 * 17 + 15)]);
    expect(owners[1]).toEqual([sectorVertex(3, 15 * 17 + 16), sectorVertex(4, 15 * 17)]);
  });

  it("keeps a sector border vertex on the mesh edge with only the sector inside the mesh", () => {
    const owners = ownersByVertex(terrainMeshSectorVertices("edge", meshMetadata([64, 16], [1, 1]), 4));
    expect(owners[0]).toEqual([sectorVertex(20, 0)]);
  });

  it("gives the seam column 256 to the 240 sectors through the seam strip quads", () => {
    const seam = [[256, 16], [256, 17]] as const;
    const owners = ownersByVertex(terrainMeshSectorVertices("seam", meshMetadata([254, 16], [1, 1], seam), 4 + seam.length));
    expect(owners).toEqual([[sectorVertex(31, 14)], [sectorVertex(31, 15)], [sectorVertex(31, 17 + 14)], [sectorVertex(31, 17 + 15)],
      [sectorVertex(31, 16)], [sectorVertex(31, 17 + 16)]]);
  });

  it("names unstaged keys, a key count that differs from the mesh and a key outside the map", () => {
    expect(terrainMeshSectorVertices("plain", null, 4)).toEqual({ status: "gap", reason: terrainSampleKeysUnstagedReason });
    expect(terrainMeshSectorVertices("short", meshMetadata([0, 0], [1, 1]), 5)).toEqual({ status: "gap", reason: "terrain-sample-keys-invalid:short" });
    expect(terrainMeshSectorVertices("far", meshMetadata([0, 0], [1, 1], [[257, 0]]), 5)).toEqual({ status: "gap", reason: "terrain-sample-outside-intensity-map:far:257,0" });
    expect(terrainMeshSectorVertices("orphan", meshMetadata([0, 0], [1, 1], [[256, 100]]), 5)).toEqual({ status: "gap", reason: "terrain-sample-keys-invalid:orphan" });
  });
});
