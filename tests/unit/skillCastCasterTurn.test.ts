import { describe, expect, it } from "vitest";
import { skillCastTurnAimOf } from "../../src/animation/skillCastCasterTurn";
import { skillCastYawRate } from "../../src/scene/world/movement/core/pawnRotation";
import { headingTowards } from "../../src/scene/world/movement/pawnHeadingTowards";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { sourceHeadingToWorldYaw, sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { boxVolumeWorld, floorSlab, pawnRules, syntheticPawnHalfHeight, syntheticPawnRadius, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { powerStrikeCast, settle, wireWith } from "./support/skillCastAnimationWiringHarness";

const sixtyHertzFrameSeconds = 1 / 60;
const casterId = "local-player", targetId = "native-musveren";
const casterFeet: SourcePosition = { x: 0, y: 0, z: 3 };
const targetFeetAlongPlusY: SourcePosition = { x: 0, y: 200, z: 3 };
const collision = { radius: syntheticPawnRadius, height: syntheticPawnHalfHeight };
const localYawStepAtSixtyHertz = 1500;

function spawnEvent(id: string, kind: WorldEntity["kind"], feet: SourcePosition): WorldEvent {
  return { type: "spawn", collision, entity: { id, kind, displayName: id, position: sourcePositionToWorld(feet), orientationRadians: sourceHeadingToWorldYaw(0),
    health: 100, maximumHealth: 100, animation: "idle" } };
}

function casterFacingPlusXWithTarget() {
  const presenter = createMovementPresenter({ collisionWorld: boxVolumeWorld([floorSlab(0)]), rules: pawnRules, reportIntent: () => undefined,
    validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: entityId => ({ isLocalPlayer: entityId === casterId, runStart: npcRunsFromFirstTick, flies: false }) });
  presenter.applyEvent(spawnEvent(casterId, "local-player", casterFeet));
  presenter.applyEvent(spawnEvent(targetId, "monster", targetFeetAlongPlusY));
  const pawnOf = (entityId: string) => presenter.inspection().pawns.find(pawn => pawn.entityId === entityId)!;
  const headings: number[] = [];
  const advanceFrames = (frames: number) => {
    for (let frame = 0; frame < frames; frame += 1) { presenter.advance(sixtyHertzFrameSeconds); headings.push(pawnOf(casterId).heading); }
  };
  return { presenter, pawnOf, headings, advanceFrames };
}

describe("skill cast caster turn", () => {
  it("turns the caster 90 degrees toward the target at the 1800 deg/s cast rate in 0.05 s of 60 Hz steps and clamps at the desired yaw", () => {
    const { presenter, pawnOf, headings, advanceFrames } = casterFacingPlusXWithTarget();
    expect(pawnOf(casterId).heading).toBe(0);
    presenter.startSkillCastTurn(casterId, targetId);
    advanceFrames(5);
    const desiredYaw = headingTowards(pawnOf(casterId).location, pawnOf(targetId).location), stepUnits = Math.round(skillCastYawRate * sixtyHertzFrameSeconds);
    expect(desiredYaw).toBe(16383);
    expect(headings).toEqual([stepUnits, 2 * stepUnits, desiredYaw, desiredYaw, desiredYaw]);
    expect(3 * sixtyHertzFrameSeconds).toBeCloseTo(0.05, 12);
  });

  it("restores the normal yaw rate once the cast ends, so a later move turns at the local rate again", () => {
    const { presenter, headings, advanceFrames } = casterFacingPlusXWithTarget();
    presenter.startSkillCastTurn(casterId, targetId);
    advanceFrames(3);
    presenter.endSkillCastTurn(casterId);
    presenter.applyEvent({ type: "move", entityId: casterId, origin: casterFeet, destination: { x: 0, y: -400, z: 3 }, moveType: 0,
      speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision });
    advanceFrames(1);
    expect(headings.at(-1)).toBe(16383 - localYawStepAtSixtyHertz);
  });

  it("restores the normal yaw rate at a native action stop through the caster turn owner, as MagicStop SetRotationRate(+0x538) does (RW-6 q9)", async () => {
    const { presenter, headings, advanceFrames } = casterFacingPlusXWithTarget();
    const { wiring, emit, playClipFrame } = wireWith({ "body-part:7": 7826 }, "S", { casterTurn: {
      start: turnTargetId => presenter.startSkillCastTurn(casterId, turnTargetId), end: () => presenter.endSkillCastTurn(casterId) } });
    emit(powerStrikeCast);
    await settle();
    playClipFrame(.3, .5);
    advanceFrames(3);
    expect(headings.at(-1)).toBe(16383);
    wiring.stopNativeAction();
    presenter.applyEvent({ type: "move", entityId: casterId, origin: casterFeet, destination: { x: 0, y: -400, z: 3 }, moveType: 0,
      speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision });
    advanceFrames(1);
    expect(headings.at(-1)).toBe(16383 - localYawStepAtSixtyHertz);
  });

  it("turns a caster that moves during an active cast at the cast yaw rate the pawn holds until the cast end", () => {
    const { presenter, headings, advanceFrames } = casterFacingPlusXWithTarget();
    presenter.startSkillCastTurn(casterId, targetId);
    presenter.applyEvent({ type: "move", entityId: casterId, origin: casterFeet, destination: { x: 0, y: 400, z: 3 }, moveType: 0,
      speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision });
    advanceFrames(1);
    expect(headings).toEqual([Math.round(skillCastYawRate * sixtyHertzFrameSeconds)]);
  });

  it("drops the cast turn of a despawned caster, so a respawned caster does not keep turning", () => {
    const { presenter, headings, advanceFrames } = casterFacingPlusXWithTarget();
    presenter.startSkillCastTurn(casterId, targetId);
    presenter.applyEvent({ type: "despawn", entityId: casterId });
    presenter.applyEvent(spawnEvent(casterId, "local-player", casterFeet));
    advanceFrames(3);
    expect(headings).toEqual([0, 0, 0]);
  });

  it("does not turn a caster without a target or toward a target that holds no pawn", () => {
    const untargeted = casterFacingPlusXWithTarget();
    untargeted.presenter.startSkillCastTurn(casterId, null);
    untargeted.advanceFrames(3);
    expect(untargeted.headings).toEqual([0, 0, 0]);
    const unplaced = casterFacingPlusXWithTarget();
    unplaced.presenter.startSkillCastTurn(casterId, "unplaced-target");
    unplaced.advanceFrames(3);
    expect(unplaced.headings).toEqual([0, 0, 0]);
  });
});

describe("skill cast turn aim", () => {
  it("aims MagicType 12 and 14 at the unsupplied +0x574 location and every other type at the event target", () => {
    expect(skillCastTurnAimOf(3, targetId)).toEqual({ targetEntityId: targetId, gap: null });
    expect(skillCastTurnAimOf(11, undefined)).toEqual({ targetEntityId: null, gap: null });
    expect(skillCastTurnAimOf(12, targetId)).toEqual({ targetEntityId: null, gap: "skill-cast-turn-aim-location-unsupplied:+0x574:magic-type-12" });
    expect(skillCastTurnAimOf(14, targetId)).toEqual({ targetEntityId: null, gap: "skill-cast-turn-aim-location-unsupplied:+0x574:magic-type-14" });
  });
});
