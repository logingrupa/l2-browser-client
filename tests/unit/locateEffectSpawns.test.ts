import { describe, expect, it } from "vitest";
import { headingTowards } from "../../src/scene/world/movement/pawnHeadingTowards";
import {
  locateEffectActorSpawn, locateEffectAttachUnportedReason, type LocateEffectPawn, type LocateEffectStageMoment,
} from "../../src/effects/locateEffectSpawns";
import { locateEffectAttachMethods, type LocateEffectPlacement } from "../../src/effects/skillEffectPlacements";

const halfTurnYawUnits = 32768;
const unboundOwner = { meshIdentity: null, drawScale: null };
const caster: LocateEffectPawn = { location: { x: 0, y: 0, z: 0 }, collisionRadiusUnits: 9, yawUnits: halfTurnYawUnits, skeletalOwner: unboundOwner };
const target: LocateEffectPawn = { location: { x: 0, y: 100, z: 0 }, collisionRadiusUnits: 18, yawUnits: 0, skeletalOwner: unboundOwner };

function placementOf(patch: Partial<LocateEffectPlacement> = {}): LocateEffectPlacement {
  return { actorObject: "lineageeffect.fixture_a", stage: "init", sourceStage: "CastingActions", side: "caster", attachMethod: "none",
    offset: { x: 0, y: 0, z: 0 }, relativeToCylinder: true, useCharacterRotation: false, sizeScale: false, onMultiTarget: false, unappliedFields: [], ...patch };
}

function momentOf(patch: Partial<LocateEffectStageMoment> = {}): LocateEffectStageMoment {
  return { caster, target, casterTurnsToTarget: true, castingLifeSeconds: null, elapsedSeconds: 0, ...patch };
}

function spawnRotationOf(placement: LocateEffectPlacement, moment: LocateEffectStageMoment) {
  const read = locateEffectActorSpawn(placement, moment);
  if (read.status !== "spawn") throw new Error(`expected a spawn, got ${read.reason}`);
  return read.spawn;
}

describe("LocateEffect spawn rotation and attach", () => {
  it("draws the yaw the caster cast turn ends at as a stand-in for the unresolved aimOrCasterRotation and names that gap", () => {
    const spawn = spawnRotationOf(placementOf(), momentOf()), casterTurnEndYawUnits = headingTowards(caster.location, target.location);
    expect(casterTurnEndYawUnits).not.toBe(caster.yawUnits);
    expect(spawn.spawnRotation).toEqual({ pitch: 0, yaw: casterTurnEndYawUnits, roll: 0 });
    expect(spawn.gaps).toEqual(expect.arrayContaining(["locate-effect-aim-or-caster-rotation-unresolved", "locate-effect-projectile-branch-unported"]));
  });

  it("draws the caster yaw as the same stand-in when the cast turns toward no target", () => {
    expect(spawnRotationOf(placementOf(), momentOf({ casterTurnsToTarget: false })).spawnRotation).toEqual({ pitch: 0, yaw: halfTurnYawUnits, roll: 0 });
    expect(spawnRotationOf(placementOf(), momentOf({ target: null })).spawnRotation).toEqual({ pitch: 0, yaw: halfTurnYawUnits, roll: 0 });
  });

  it("takes the owner rotation for bUseCharacterRotation, the target when bSpawnOnTarget, and names no aim gap", () => {
    const spawn = spawnRotationOf(placementOf({ side: "target", stage: "shot", useCharacterRotation: true, attachMethod: "trail" }), momentOf());
    expect(spawn.spawnRotation).toEqual({ pitch: 0, yaw: 0, roll: 0 });
    expect(spawn.spawnLocation).toEqual(target.location);
    expect(spawn.gaps).not.toContain("locate-effect-aim-or-caster-rotation-unresolved");
    expect(spawn.gaps).not.toContain("locate-effect-projectile-branch-unported");
    expect(spawn.gaps).toContain("locate-effect-trail-follow-unported");
  });

  it("names the bone attach methods as unported and spawn-places only None and Trail", () => {
    expect(locateEffectAttachMethods.map(attachMethod => [attachMethod, locateEffectAttachUnportedReason(placementOf({ attachMethod }))])).toEqual([
      ["none", null], ["right-hand", "locate-effect-attach-unported:right-hand"], ["left-hand", "locate-effect-attach-unported:left-hand"],
      ["specified-bone", "locate-effect-attach-unported:specified-bone"], ["specified-alias", "locate-effect-attach-unported:specified-alias"], ["trail", null],
      ["right-foot", "locate-effect-attach-unported:right-foot"], ["left-foot", "locate-effect-attach-unported:left-foot"]]);
  });
});
