import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import { createMeleeAttackAnimation, type MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import {
  meleeAttackStopRw12Answer, meleeAttackStopWaitRequestOf,
} from "../../src/animation/meleeAttackStopWaitRequest";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { followPawnLocomotionServerInputs } from "../../src/runtime/pawnLocomotionServerInputs";
import type { WorldEvent } from "../../src/world/worldTypes";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterBowReferences, servedMFighterHandCombatWaitWalkAndTurnReferences,
  servedMFighterHandWaitPoseReferences, servedMFighterMeleeAttackReferences, servedMFighterRunAndWaitReferences, servedMFighterWeaponTypes,
} from "./support/nativeAnimationFamiliesFixture";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const servedMFighterFamilies = memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument([
  ...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences,
  ...servedMFighterMeleeAttackReferences, ...servedMFighterBowReferences])));
const servedMoveMultiplier = 1.25;
const powerStrikeClipOfRw12Capture = "SpAtk01_1HS_MFighter";
const sourcePosition = { x: 0, y: 0, z: 0 };
const pawnId = "local-player";

interface AttackingPawn {
  readonly locomotion: PawnLocomotionAnimation;
  readonly melee: MeleeAttackAnimation;
  readonly attackClip: string;
}

function pawnPlayingItsAttackClip(weaponType: number): AttackingPawn {
  const weaponTypeRead = () => ({ status: "resolved" as const, weaponType });
  const locomotion = createPawnLocomotionAnimation({ families: servedMFighterFamilies, weaponType: weaponTypeRead, runStart: () => npcRunsFromFirstTick,
    animationRates: undefined });
  locomotion.setServedMoveMultiplier(servedMoveMultiplier);
  locomotion.setCombatStance(true);
  const melee = createMeleeAttackAnimation({ families: servedMFighterFamilies, weaponType: weaponTypeRead, appRand: () => 0, animationRates: undefined,
    currentWaitAnimation: () => locomotion.currentWaitAnimation() });
  melee.runOnAttack();
  const { clipToPlay } = melee.tickNativeActionProcess({ clip: "AtkWait_Hand_MFighter", replacedSinceAttackEvent: false, attackShotCountOfClip: () => 1,
    isLoadedClip: () => true });
  if (clipToPlay === null) throw new Error("The attack drew no clip.");
  melee.noteChannelZeroClipStarted(clipToPlay.clip);
  return { locomotion, melee, attackClip: clipToPlay.clip };
}

function waitRequestOf(attackClip: string, key: string, clip: string) {
  return { stoppedAttackClip: attackClip, wait: { status: "play", key, clip }, rate: { status: "served", rate: servedMoveMultiplier },
    tweenSeconds: pawnStateChangeTweenSeconds, loop: true, replacedBy: null };
}

function followedServerInputs({ locomotion, melee }: AttackingPawn) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  followPawnLocomotionServerInputs({ subscribe: listener => { listeners.push(listener); return () => undefined; } }, [], pawnId, locomotion,
    { stopMove: () => undefined, stopNativeAction: () => melee.stopNativeAction() }, { readPrivateStoreType() {} });
  return (event: WorldEvent) => { for (const listener of listeners) listener(event); };
}

describe("AttackStop wait request at NActionStop (RW-12 q2)", () => {
  it("records the combat wait at rate +0x6b4, tween 0.1 and loop for a sword attack whose clip channel 0 plays, then the Power Strike clip that replaced it (sword states 3 and 5, Power Strike)", () => {
    const pawn = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_HAND);
    expect(pawn.attackClip).toBe("Atk01_Hand_MFighter");
    pawn.melee.stopNativeAction();
    expect(pawn.melee.action()).toEqual(idleMeleeAttackAction);
    expect(pawn.melee.inspection().attackStopWaitRequest).toEqual(waitRequestOf(pawn.attackClip, "AtkWaitAnimName[0]", "AtkWait_Hand_MFighter"));
    pawn.melee.noteChannelZeroClipStarted(powerStrikeClipOfRw12Capture);
    pawn.melee.noteChannelZeroClipStarted("Wait_Hand_MFighter");
    expect(pawn.melee.inspection().attackStopWaitRequest?.replacedBy).toBe(powerStrikeClipOfRw12Capture);
    expect(pawnStateChangeTweenSeconds).toBe(Math.fround(0.1));
    for (const pin of ["0x1062f880", "0x1062f921", "0x1089df54", "+0x6b4", "manifest 7699f5d8", "q2.json 3be5f877", "events.json 01e78a49"]) {
      expect(meleeAttackStopRw12Answer).toContain(pin);
    }
    expect(pawn.melee.inspection().source).toContain(meleeAttackStopRw12Answer);
    expect(pawn.melee.inspection().namedGaps.map(gap => gap.name)).not.toContain("melee-attack-stop-wait-unported");
  });

  it("requests DeathWait when OnDie stops the attack, since bDead is set before NActionStop, and the Death clip replaces it (sword states 3 and 5, OnDie)", () => {
    const pawn = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_HAND);
    followedServerInputs(pawn)({ type: "die", entityId: pawnId });
    expect(pawn.melee.inspection().attackStopWaitRequest).toEqual(waitRequestOf(pawn.attackClip, "DeathWaitAnimName[0]", "DeathWait_MFighter"));
    const death = pawn.locomotion.tickStationary({ deltaSeconds: 0, yawRadians: 0, channel: { clip: pawn.attackClip, rate: 1,
      completed: false, isLoadedClip: () => true } });
    if (death.kind !== "play-once") throw new Error("The death transition did not play.");
    pawn.melee.noteChannelZeroClipStarted(death.clip);
    expect(pawn.melee.inspection().attackStopWaitRequest?.replacedBy).toBe("Death_MFighter");
  });

  it("requests the combat wait, not SitWait, when a sit stops the attack, since OnChangeWaitType calls NActionStop before it sets the wait type (sword states 3 and 5, sit)", () => {
    const pawn = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_HAND);
    followedServerInputs(pawn)({ type: "change-wait-type", entityId: pawnId, waitType: "sit", position: sourcePosition });
    expect(pawn.melee.inspection().attackStopWaitRequest).toEqual(waitRequestOf(pawn.attackClip, "AtkWaitAnimName[0]", "AtkWait_Hand_MFighter"));
    expect(pawn.locomotion.currentWaitPose().waitType).toBe(0);
  });

  it("records the bow combat wait for a bow attack (action 2) whose clip channel 0 plays (bow states 4 to 6, Power Strike)", () => {
    const pawn = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_BOW);
    expect(pawn.melee.action()).toMatchObject({ process: "BowAttackProcess", action: 2, attackState: 4 });
    pawn.melee.stopNativeAction();
    expect(pawn.melee.inspection().attackStopWaitRequest).toEqual(waitRequestOf("Atk01_Bow_MFighter", "AtkWaitAnimName[5]", "AtkWait_Bow_MFighter"));
  });

  it("requests no wait before the attack clip plays, once another clip took channel 0, or for the throw action 7, which never calls AttackStop, and shows no earlier request after such a stop", () => {
    const beforeItsClip = createMeleeAttackAnimation({ families: servedMFighterFamilies, appRand: () => 0, animationRates: undefined,
      weaponType: () => ({ status: "resolved", weaponType: servedMFighterWeaponTypes.WT_HAND }), currentWaitAnimation: currentWaitAnimationUnreadInTest });
    beforeItsClip.runOnAttack();
    beforeItsClip.stopNativeAction();
    expect(beforeItsClip.inspection().attackStopWaitRequest).toBeNull();
    const replaced = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_HAND);
    replaced.melee.noteChannelZeroClipStarted(powerStrikeClipOfRw12Capture);
    replaced.melee.stopNativeAction();
    expect(replaced.melee.inspection().attackStopWaitRequest).toBeNull();
    const stoppedTwice = pawnPlayingItsAttackClip(servedMFighterWeaponTypes.WT_HAND);
    stoppedTwice.melee.stopNativeAction();
    expect(stoppedTwice.melee.inspection().attackStopWaitRequest).not.toBeNull();
    stoppedTwice.melee.runOnAttack();
    stoppedTwice.melee.stopNativeAction();
    expect(stoppedTwice.melee.inspection().attackStopWaitRequest).toBeNull();
    expect(meleeAttackStopWaitRequestOf({ process: "ThrowAttackProcess", action: 7, attackState: 4, clip: "atk01", targetHeld: true }, "atk01",
      currentWaitAnimationUnreadInTest)).toBeNull();
  });
});
