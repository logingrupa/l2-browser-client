import { describe, expect, it } from "vitest";
import { createCollisionWorld, type CollisionWorld } from "../../src/scene/world/movement/core/collisionWorld";
import { decodeNativeTileCollision, decodeNativeTileCollisionCell } from "../../src/scene/world/movement/core/decodeNativeTileCollision";
import { residentPrimitives } from "../../src/scene/world/movement/core/residentPrimitives";
import { governingPhysicsVolume, volumesContaining } from "../../src/scene/world/movement/core/volumeContainment";
import { collisionTileArrays, committedMovementRules, emptyChunkArrays, type BoxVolumeDeclaration } from "../fixtures/movement/movementCollisionFixtures";
import { blockingBox, physicsBox } from "../fixtures/movement/pawnWorldFixtures";
import { readCollisionFixturePayload } from "../support/nativeTileCollisionFixture";

const rules = committedMovementRules();
const westTileId = "20_20", eastTileId = "21_20";
const westChunkFootprint = { minimumX: -4096, minimumY: -4096, maximumX: 0, maximumY: 4096 };
const eastChunkFootprint = { minimumX: 0, minimumY: -4096, maximumX: 4096, maximumY: 4096 };
const straddlingCentre = [0, 0, 0] as const, straddlingHalfSize = [1024, 512, 256] as const;

function addCell(world: CollisionWorld, tileId: string, chunkId: string, footprint: typeof westChunkFootprint): void {
  const cellId = `${tileId}/${chunkId}`;
  world.requireCell(cellId, footprint);
  world.addCell(cellId, decodeNativeTileCollisionCell(readCollisionFixturePayload(emptyChunkArrays()), { cellId, tileId }));
}

function addTile(world: CollisionWorld, tileId: string, volumes: readonly BoxVolumeDeclaration[]): void {
  world.setCollisionTile(decodeNativeTileCollision(readCollisionFixturePayload(collisionTileArrays(undefined, volumes)), tileId));
}

function twoChunkTileWorld(volumes: readonly BoxVolumeDeclaration[]): CollisionWorld {
  const world = createCollisionWorld();
  addCell(world, westTileId, "chunk-0-0", westChunkFootprint);
  addCell(world, westTileId, "chunk-1-0", eastChunkFootprint);
  addTile(world, westTileId, volumes);
  return world;
}

const dry = (priority: number) => physicsBox(straddlingCentre, straddlingHalfSize, { water: false, priority });
const water = (priority: number) => physicsBox(straddlingCentre, straddlingHalfSize, { water: true, priority });

describe("tile volume containment", () => {
  it("tests a volume whose brush crosses two resident chunks once per query, on both sides of the chunk edge", () => {
    const world = twoChunkTileWorld([water(0)]);
    for (const x of [-512, 512]) {
      expect(volumesContaining(world, { x, y: 0, z: 0 }, rules).map(containing => [containing.tileId, containing.volumeIndex, containing.volume.exportIndex]))
        .toEqual([[westTileId, 0, 900]]);
    }
  });

  it("traces a blocking volume crossing two resident chunks as one primitive", () => {
    const world = twoChunkTileWorld([blockingBox(straddlingCentre, straddlingHalfSize)]);
    expect(residentPrimitives(world, {}, rules, "line").filter(primitive => primitive.source === "blocking-volume")).toHaveLength(1);
  });

  it("keeps export order, so the first of equal priority volumes governs and a higher priority wins wherever it sits", () => {
    expect(governingPhysicsVolume(volumesContaining(twoChunkTileWorld([water(0), dry(0)]), { x: 0, y: 0, z: 0 }, rules))?.volume.water).toBe(true);
    expect(governingPhysicsVolume(volumesContaining(twoChunkTileWorld([dry(0), water(0)]), { x: 0, y: 0, z: 0 }, rules))?.volume.water).toBe(false);
    expect(governingPhysicsVolume(volumesContaining(twoChunkTileWorld([dry(0), water(5), dry(5)]), { x: 0, y: 0, z: 0 }, rules))?.volume.exportIndex).toBe(901);
  });

  it("lists the volumes of every resident tile in tile order and drops a tile's volumes with its last resident chunk", () => {
    const world = createCollisionWorld();
    addCell(world, eastTileId, "chunk-0-0", eastChunkFootprint);
    addTile(world, eastTileId, [water(0)]);
    addCell(world, westTileId, "chunk-0-0", westChunkFootprint);
    addTile(world, westTileId, [dry(0)]);
    expect(volumesContaining(world, { x: 0, y: 0, z: 0 }, rules).map(containing => [containing.tileId, containing.volume.water]))
      .toEqual([[westTileId, false], [eastTileId, true]]);
    world.removeCell(`${westTileId}/chunk-0-0`);
    expect(volumesContaining(world, { x: 0, y: 0, z: 0 }, rules).map(containing => containing.tileId)).toEqual([eastTileId]);
  });
});
