import { describe, expect, it } from "vitest";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import { footstepBaseOfFloor } from "../../src/runtime/footstepNotifyContext";
import { replaceFixtureArray } from "../support/nativeTileCollisionFixture";
import { collisionWorldFromFixtures, committedMovementRules, mixedChunkArrays, mixedTileVolumes } from "../fixtures/movement/movementCollisionFixtures";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";

const pinned = fs3Fixture.nonBlockingIcePlacement;
const rules = committedMovementRules();
const placementDecisionSlots = 1, placementDecisionDeclaredNone = 0;
const downRayAtPlacement = { start: { x: 1600, y: -2400, z: 150 }, end: { x: 1600, y: -2400, z: -2000 }, extent: { x: 0, y: 0, z: 0 } };

function worldWithPlacements(exportIndices: readonly number[], decisions: readonly number[], meshes: readonly number[]) {
  const arrays = [["PLAC.exportIndex", exportIndices], ["PLAC.decision", decisions], ["PLAC.mesh", meshes]] as const;
  return collisionWorldFromFixtures(arrays.reduce((chunk, [name, values]) => replaceFixtureArray(chunk, name, values), mixedChunkArrays()), null, mixedTileVolumes);
}

describe("non-blocking placements never become the footstep Base (FS-3 q6)", () => {
  it("pins StaticMeshActor2208 as non-colliding in the placement data and declared-none in the chunk collision", () => {
    expect(fs3Fixture.answers[pinned.answer]).toBe("ff80dfa840e43ad44ffd8391b3d82ec3eeb23ea0d8396b00d0ebd71e3aee8965");
    expect(pinned.placement.id).toBe(`interlude:20_20.${pinned.actor}`);
    expect(Object.values(pinned.placement.collision).every(flag => !flag)).toBe(true);
    expect(pinned.chunkCollision).toMatchObject({ decisionCode: placementDecisionDeclaredNone, mesh: -1 });
    expect(pinned.floorPlacement).toMatchObject({ decisionCode: placementDecisionSlots });
    expect(Object.keys(pinned.capturedBases)).not.toContain(pinned.actor);
    expect(pinned.tileCensus.serializedNonCollidingDeclaredNone).toBe(pinned.tileCensus.serializedNonColliding);
    expect(pinned.tileCensus.classDefaultCollisionSlots).toBe(pinned.tileCensus.classDefaultCollision);
  });

  it("lets the floor trace pass a declared-none placement even when it carries a mesh, and stop on the slots placement", () => {
    const blocking = singleLineCheck(worldWithPlacements([pinned.floorPlacement.exportIndex, pinned.placement.exportIndex],
      [placementDecisionSlots, placementDecisionDeclaredNone], [0, -1]), downRayAtPlacement, rules)!;
    expect(blocking.primitive).toMatchObject({ kind: "static-mesh", exportIndex: pinned.floorPlacement.exportIndex });
    const nonBlocking = singleLineCheck(worldWithPlacements([pinned.placement.exportIndex, pinned.floorPlacement.exportIndex],
      [placementDecisionDeclaredNone, placementDecisionDeclaredNone], [0, -1]), downRayAtPlacement, rules)!;
    expect(nonBlocking.primitive.kind).toBe("terrain");
    expect(footstepBaseOfFloor({ primitive: nonBlocking.primitive, placementId: null }, () => null)).toEqual({ kind: "terrain", actor: "TerrainInfo" });
  });
});
