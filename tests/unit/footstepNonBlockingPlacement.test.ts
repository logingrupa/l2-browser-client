import { describe, expect, it } from "vitest";
import { singleLineCheck } from "../../src/scene/world/movement/core/lineCheck";
import { footstepBaseOfFloor } from "../../src/runtime/footstepNotifyContext";
import { replaceFixtureArray } from "../support/nativeTileCollisionFixture";
import { collisionWorldFromFixtures, committedMovementRules, mixedChunkArrays, mixedTileVolumes } from "../fixtures/movement/movementCollisionFixtures";
import { fs3Fixture } from "../fixtures/audio/footstepNotifyFs3Fixture";

const pinned = fs3Fixture.nonBlockingIcePlacement;
const rules = committedMovementRules();
const placementDecisionSlots = pinned.floorPlacement.decisionCode, placementDecisionDeclaredNone = pinned.chunkCollision.decisionCode;
const downRayAtPlacement = { start: { x: 1600, y: -2400, z: 150 }, end: { x: 1600, y: -2400, z: -2000 }, extent: { x: 0, y: 0, z: 0 } };

function worldWithPlacements(exportIndices: readonly number[], decisions: readonly number[], meshes: readonly number[]) {
  const arrays = [["PLAC.exportIndex", exportIndices], ["PLAC.decision", decisions], ["PLAC.mesh", meshes]] as const;
  return collisionWorldFromFixtures(arrays.reduce((chunk, [name, values]) => replaceFixtureArray(chunk, name, values), mixedChunkArrays()), null, mixedTileVolumes);
}

describe("non-blocking placements never become the footstep Base (FS-3 q6)", () => {
  it("lets the floor trace pass the pinned declared-none StaticMeshActor2208 code even when it carries a mesh, and stop on the pinned slots floor placement", () => {
    const blocking = singleLineCheck(worldWithPlacements([pinned.floorPlacement.exportIndex, pinned.placement.exportIndex],
      [placementDecisionSlots, placementDecisionDeclaredNone], [0, -1]), downRayAtPlacement, rules)!;
    expect(blocking.primitive).toMatchObject({ kind: "static-mesh", exportIndex: pinned.floorPlacement.exportIndex });
    const nonBlocking = singleLineCheck(worldWithPlacements([pinned.placement.exportIndex, pinned.floorPlacement.exportIndex],
      [placementDecisionDeclaredNone, placementDecisionDeclaredNone], [0, -1]), downRayAtPlacement, rules)!;
    expect(nonBlocking.primitive.kind).toBe("terrain");
    expect(footstepBaseOfFloor({ primitive: nonBlocking.primitive, placementId: null }, () => null)).toEqual({ kind: "terrain", actor: "TerrainInfo" });
  });
});
