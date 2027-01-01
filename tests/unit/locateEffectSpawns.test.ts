import { describe, expect, it } from "vitest";
import { vectorRotation } from "../../src/environment/model/lightmapRebuild/rotatorVector";
import { locateEffectActorSpawn, locateEffectAttachUnportedReason, type LocateEffectPawn, type LocateEffectStageMoment } from "../../src/effects/locateEffectSpawns";
import { locateEffectAttachMethods, type LocateEffectPlacement } from "../../src/effects/skillEffectPlacements";
import { spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { locateEffectPawnPitchRollUnheldGap, locateEffectProjectileBranchUnportedGap, locateEffectRelativeTrailRotEmitterUncapturedGap, locateEffectTargetPositionUnreadGap,
  locateEffectTrailSelfRotationUnreadGap } from "../../src/effects/locateEffectGapNames";

const reaFacingAwayCasterYawUnits = 49152;
const reaFacingAwaySpawnRotation = { pitch: 0, yaw: 16383, roll: 0 };
const unboundOwner = { meshIdentity: null, drawScale: null, originZ: null };
const reaCaster: LocateEffectPawn = { entityId: "caster", location: { x: 100, y: 200, z: 300 }, collisionRadiusUnits: 9, yawUnits: reaFacingAwayCasterYawUnits,
  skeletalOwner: unboundOwner };
const reaTarget: LocateEffectPawn = { entityId: "target", location: { x: 100, y: 240, z: 300 }, collisionRadiusUnits: 18, yawUnits: 0, skeletalOwner: unboundOwner };

function placementOf(patch: Partial<LocateEffectPlacement> = {}): LocateEffectPlacement {
  return { actorObject: "lineageeffect.fixture_a", stage: "init", sourceStage: "CastingActions", side: "caster", attachMethod: "none",
    offset: { x: 0, y: 0, z: 0 }, relativeToCylinder: true, useCharacterRotation: false, actorRotEmitter: false, sizeScale: false, onMultiTarget: false, unappliedFields: [],
    ...patch };
}

function momentOf(patch: Partial<LocateEffectStageMoment> = {}): LocateEffectStageMoment {
  const pawns = new Map([reaCaster, reaTarget].map(pawn => [pawn.entityId, pawn]));
  return { caster: reaCaster, targetId: reaTarget.entityId, target: reaTarget, castingLifeSeconds: null, elapsedSeconds: 0,
    pawnNow: entityId => pawns.get(entityId) ?? null, ...patch };
}

function worldPoint(location: { readonly x: number; readonly y: number; readonly z: number }): number[] {
  const world = sourcePositionToWorld(location);
  return [world.x, world.y, world.z];
}

function spawnOf(placement: LocateEffectPlacement, moment: LocateEffectStageMoment) {
  const read = locateEffectActorSpawn(placement, moment);
  if (read.status !== "spawn") throw new Error(`expected a spawn, got ${read.reason}`);
  return read.spawn;
}

describe("LocateEffect spawn rotation and attach", () => {
  it("turns both stages of the REA facing-away fixture to the caster-to-target bearing (0, 16383, 0), the shot owned by the target", () => {
    const casting = spawnOf(placementOf(), momentOf());
    const shot = spawnOf(placementOf({ stage: "shot", sourceStage: "ShotActions", side: "target" }), momentOf());
    expect(casting.spawnRotation).toEqual(reaFacingAwaySpawnRotation);
    expect(casting.spawnLocation).toEqual(reaCaster.location);
    expect(shot.spawnRotation).toEqual(reaFacingAwaySpawnRotation);
    expect(shot.spawnLocation).toEqual(reaTarget.location);
    expect([...casting.gaps, ...shot.gaps]).not.toContain(locateEffectPawnPitchRollUnheldGap);
  });

  it("uses the caster rotation for a null target and for a target that is the caster", () => {
    const casterYawRotation = { pitch: 0, yaw: reaFacingAwayCasterYawUnits, roll: 0 };
    const untargeted = spawnOf(placementOf(), momentOf({ targetId: null, target: null }));
    const selfTargeted = spawnOf(placementOf({ side: "target", stage: "shot", sourceStage: "ShotActions" }),
      momentOf({ targetId: reaCaster.entityId, target: { ...reaCaster } }));
    expect(untargeted.spawnRotation).toEqual(casterYawRotation);
    expect(selfTargeted.spawnRotation).toEqual(casterYawRotation);
    expect(untargeted.gaps).toContain(locateEffectPawnPitchRollUnheldGap);
    expect(selfTargeted.gaps).toContain(locateEffectPawnPitchRollUnheldGap);
  });

  it("leaves a caster spawn unplaced as locate-effect-target-position-unread when the event names a target whose position is not read", () => {
    const unreadTarget = momentOf({ target: null });
    expect(locateEffectActorSpawn(placementOf(), unreadTarget)).toEqual({ status: "unplaced", reason: locateEffectTargetPositionUnreadGap });
    expect(locateEffectActorSpawn(placementOf({ stage: "shot", sourceStage: "ShotActions" }), unreadTarget))
      .toEqual({ status: "unplaced", reason: locateEffectTargetPositionUnreadGap });
    expect(spawnOf(placementOf({ useCharacterRotation: true }), unreadTarget).spawnRotation).toEqual({ pitch: 0, yaw: reaFacingAwayCasterYawUnits, roll: 0 });
    expect(spawnOf(placementOf(), momentOf({ targetId: null, target: null })).spawnRotation).toEqual({ pitch: 0, yaw: reaFacingAwayCasterYawUnits, roll: 0 });
  });

  it("zeroes the bearing pitch in the spawn rotation while the cylinder offset turns by the full rotator", () => {
    const raisedTarget = { ...reaTarget, location: { x: 100, y: 240, z: 340 } };
    const bearing = vectorRotation([0, 40, 40]);
    const spawn = spawnOf(placementOf({ offset: { x: 1, y: 0, z: 0 } }), momentOf({ target: raisedTarget }));
    const forward = rotatorAxes(bearing).forward;
    expect(bearing.pitch).not.toBe(0);
    expect(spawn.spawnRotation).toEqual({ pitch: 0, yaw: bearing.yaw, roll: bearing.roll });
    expect(spawn.spawnLocation.z).toBe(Math.fround(reaCaster.location.z + Math.fround(reaCaster.collisionRadiusUnits * forward.z)));
    expect(spawn.spawnLocation.z).toBeGreaterThan(reaCaster.location.z);
  });

  it("takes the owner rotation for bUseCharacterRotation, the target when bSpawnOnTarget, and names the uncaptured relative trailer only when its actor has bRotEmitter", () => {
    const relativeTrail = { side: "target", stage: "shot", useCharacterRotation: true, attachMethod: "trail" } as const;
    const spawn = spawnOf(placementOf({ ...relativeTrail, actorRotEmitter: true }), momentOf());
    expect(spawn.spawnRotation).toEqual({ pitch: 0, yaw: reaTarget.yawUnits, roll: 0 });
    expect(spawn.spawnLocation).toEqual(reaTarget.location);
    expect(spawn.gaps).toEqual(expect.arrayContaining([locateEffectTrailSelfRotationUnreadGap, locateEffectRelativeTrailRotEmitterUncapturedGap, locateEffectPawnPitchRollUnheldGap]));
    expect(spawn.trail!.turnsWithOwner).toBe(true);
    const unrotatingRelative = spawnOf(placementOf(relativeTrail), momentOf());
    expect(unrotatingRelative.gaps).toContain(locateEffectTrailSelfRotationUnreadGap);
    expect(unrotatingRelative.gaps).not.toContain(locateEffectRelativeTrailRotEmitterUncapturedGap);
    const prePivot = spawnOf(placementOf({ attachMethod: "trail", actorRotEmitter: true }), momentOf());
    expect(prePivot.gaps).not.toContain(locateEffectRelativeTrailRotEmitterUncapturedGap);
    expect(prePivot.trail!.turnsWithOwner).toBe(false);
  });

  it("follows a Trail owner every update, turning a bUseCharacterRotation offset with it, and stays put once the owner is gone (RW-11 q4 trail physics)", () => {
    const pawns = new Map<string, LocateEffectPawn>([[reaCaster.entityId, reaCaster], [reaTarget.entityId, reaTarget]]);
    const moment = momentOf({ pawnNow: entityId => pawns.get(entityId) ?? null });
    const prePivot = spawnOf(placementOf({ attachMethod: "trail", offset: { x: 1, y: 0, z: 0 } }), moment);
    const relative = spawnOf(placementOf({ attachMethod: "trail", useCharacterRotation: true, offset: { x: 1, y: 0, z: 0 } }), moment);
    const prePivotActor = spawnSkillDispatchEffectActor(prePivot), relativeActor = spawnSkillDispatchEffectActor(relative);
    const startOffset = { x: prePivot.spawnLocation.x - reaCaster.location.x, y: prePivot.spawnLocation.y - reaCaster.location.y };
    pawns.set(reaCaster.entityId, { ...reaCaster, location: { x: 150, y: 260, z: 300 }, yawUnits: 0 });
    prePivotActor.update(.1); relativeActor.update(.1);
    const prePivotFollowed = worldPoint({ x: Math.fround(150 + startOffset.x), y: Math.fround(260 + startOffset.y), z: 300 });
    expect(prePivotActor.inspection().location).toEqual(prePivotFollowed);
    expect(relativeActor.inspection().location).toEqual(worldPoint({ x: 150 + reaCaster.collisionRadiusUnits, y: 260, z: 300 }));
    pawns.delete(reaCaster.entityId);
    prePivotActor.update(.1);
    expect(prePivotActor.inspection()).toMatchObject({ trailOwnerLost: true, location: prePivotFollowed });
    expect(spawnSkillDispatchEffectActor(spawnOf(placementOf(), moment)).inspection().trailOwnerLost).toBeNull();
  });

  it("writes every followed trail pose into one pose object per trail instead of allocating a pose each frame", () => {
    const pawns = new Map<string, LocateEffectPawn>([[reaCaster.entityId, reaCaster], [reaTarget.entityId, reaTarget]]);
    const trail = spawnOf(placementOf({ attachMethod: "trail", offset: { x: 1, y: 0, z: 0 } }), momentOf({ pawnNow: entityId => pawns.get(entityId) ?? null }));
    const first = trail.trail!.pose()!;
    const firstPosition = first.position.asArray();
    pawns.set(reaCaster.entityId, { ...reaCaster, location: { x: 150, y: 260, z: 300 } });
    const second = trail.trail!.pose()!;
    expect(second).toBe(first);
    expect(second.position.asArray()).not.toEqual(firstPosition);
  });

  it("lists no projectile branch gap for a spawn whose notify actor is the casting pawn", () => {
    const stages = [placementOf(), placementOf({ stage: "shot", sourceStage: "ShotActions", side: "target" }), placementOf({ useCharacterRotation: true })];
    expect(stages.flatMap(placement => spawnOf(placement, momentOf()).gaps)).not.toContain(locateEffectProjectileBranchUnportedGap);
  });

  it("names the bone attach methods as unported and spawn-places only None and Trail", () => {
    expect(locateEffectAttachMethods.map(attachMethod => [attachMethod, locateEffectAttachUnportedReason(placementOf({ attachMethod }))])).toEqual([
      ["none", null], ["right-hand", "locate-effect-attach-unported:right-hand"], ["left-hand", "locate-effect-attach-unported:left-hand"],
      ["specified-bone", "locate-effect-attach-unported:specified-bone"], ["specified-alias", "locate-effect-attach-unported:specified-alias"], ["trail", null],
      ["right-foot", "locate-effect-attach-unported:right-foot"], ["left-foot", "locate-effect-attach-unported:left-foot"]]);
  });
});
