import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import type { MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { runPrivateStoreReader } from "../../src/animation/privateStoreAction";
import { freezeAnimAtPosition } from "../../src/animation/pawnSameAnimCheck";
import { nativeChannelRate } from "../../src/assets/package/nativeClipStart";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PrivateStoreType, WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import {
  nativeVisualClips, nativeVisualClipTiming, nativeVisualFixture, nativeVisualFixtureFramesPerSecond, nativeVisualWaitFrameOnAnimEndLeftover,
} from "../fixtures/nativeVisualFixture";
import { waitPoseRw2 } from "../fixtures/waitPoseRw2Fixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterMeleeAttackReferences, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { bareHandedMeleeAttack, localPlayerAnimationOwnersOf } from "./support/nativeVisualPawnLocomotionFixture";

const fallAnimNameServedWithoutHandValueReference = { key: "FallAnimName[5]", line: 40, reference: "synthetic_unmatched", selectionPath: "unverified",
  status: "missing", matchingExportedClips: [] };
const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences, ...servedMFighterMeleeAttackReferences,
  fallAnimNameServedWithoutHandValueReference]));
const servedClips = ["Wait_Hand_MFighter", "Run_Hand_MFighter", "Walk_Hand_MFighter", "AtkWait_Hand_MFighter", "Atk01_Hand_MFighter",
  ...servedMFighterHandWaitPoseReferences.map(reference => reference.reference)];
const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const secondsPastTweenedFixtureClip = 2.2;
const poseTransitionPlayRateWithoutServedRates = 1;

describe("wait pose transitions on the local player's native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, clipPreview: NativeClipPreviewHub;
  let meleeAttack: MeleeAttackAnimation;
  let cueStarts: (string | null)[];
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); cueStarts = []; clipPreview = createNativeClipPreviewHub();
    locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
    const cueRecorder = { bindActor: () => ({ start: (clock: NativeActorClock) => { cueStarts.push(clock.clip); }, advance() {}, dispose() {} }) };
    meleeAttack = bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage));
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ additionalClipNames: servedClips }),
      localPlayerAnimationOwners: localPlayerAnimationOwnersOf(locomotion, meleeAttack) }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined,
    cueRecorder, clipPreview)(scene, localPlayer);
    await visual.ready;
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("plays Sit once, then loops SitWait from the AnimEnd of the same update", () => {
    visual.animation.update(0);
    locomotion.changeWaitType("sit");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sit.clip, frame: 0, looping: false });
    visual.animation.update(1);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sit.clip, looping: false });
    visual.animation.update(secondsPastTweenedFixtureClip - 1);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true,
      frame: nativeVisualWaitFrameOnAnimEndLeftover({ playRate: poseTransitionPlayRateWithoutServedRates, tweenSeconds: waitPoseRw2.sit.tweenSeconds,
        updateSeconds: [1, secondsPastTweenedFixtureClip - 1] }) });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true });
  });

  it("dies on Death with its cue, loops DeathWait, revives on Rebirth, then waits, and HP 0 alone plays no death", () => {
    visual.setEntity({ ...localPlayer, health: 0 });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    locomotion.die();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, frame: 0, looping: false });
    expect(cueStarts.at(-1)).toBe(waitPoseRw2.die.clip);
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true,
      frame: nativeVisualWaitFrameOnAnimEndLeftover({ playRate: poseTransitionPlayRateWithoutServedRates, tweenSeconds: waitPoseRw2.die.tweenSeconds,
        updateSeconds: [secondsPastTweenedFixtureClip] }) });
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    locomotion.revive();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.revive.clip, frame: 0, looping: false });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.reviveWait.clip, looping: true,
      frame: nativeVisualWaitFrameOnAnimEndLeftover({ playRate: poseTransitionPlayRateWithoutServedRates, tweenSeconds: waitPoseRw2.revive.tweenSeconds,
        updateSeconds: [secondsPastTweenedFixtureClip] }) });
    expect(cueStarts).toEqual(["Wait_Hand_MFighter", waitPoseRw2.die.clip, waitPoseRw2.deathWait.clip, waitPoseRw2.revive.clip,
      waitPoseRw2.reviveWait.clip]);
  });

  it("RW16-2: freezes DeathWait at the clamped channel rate on the second check past frame 0 and starts no clip until the revive", () => {
    visual.animation.update(0);
    locomotion.die();
    visual.animation.update(0);
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    const { durationSeconds, frameCount } = nativeVisualClipTiming;
    const frozenFrame = freezeAnimAtPosition(Math.fround(nativeChannelRate(waitPoseRw2.deathWait.rate, durationSeconds) * frameCount), frameCount)
      * durationSeconds * nativeVisualFixtureFramesPerSecond;
    const framesOfHalfSecondUpdates = Array.from({ length: 4 }, () => { visual.animation.update(.5); return visual.animation.playback?.frame; });
    expect(framesOfHalfSecondUpdates.slice(1)).toEqual([frozenFrame, frozenFrame, frozenFrame]);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 2, sameAnim: true });
    expect(cueStarts).toEqual(["Wait_Hand_MFighter", waitPoseRw2.die.clip, waitPoseRw2.deathWait.clip]);
    locomotion.revive();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.revive.clip, frame: 0, looping: false });
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 0, sameAnim: false });
  });

  it("RW16-1: a sitting pawn's private store action freezes SitWait on the second check after the reader, and store 0 resumes it at the wait rate", () => {
    locomotion.setServedMoveMultiplier(1);
    visual.animation.update(0);
    locomotion.changeWaitType("sit");
    visual.animation.update(0);
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true });
    const readPrivateStoreType = (storeType: PrivateStoreType) => runPrivateStoreReader(storeType, meleeAttack, () => meleeAttack.stopNativeAction());
    readPrivateStoreType(1);
    const framesAfterStoreOne = Array.from({ length: 4 }, () => { visual.animation.update(.1); return visual.animation.playback?.frame; });
    expect(framesAfterStoreOne[1]).not.toBe(framesAfterStoreOne[0]);
    expect(framesAfterStoreOne.slice(2)).toEqual([framesAfterStoreOne[1], framesAfterStoreOne[1]]);
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 2, sameAnim: true });
    expect(meleeAttack.action()).toEqual({ process: "private-store", action: 9, targetHeld: true });
    readPrivateStoreType(0);
    const framesAfterStoreZero = Array.from({ length: 2 }, () => { visual.animation.update(.1); return visual.animation.playback?.frame; });
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 0, sameAnim: false });
    expect(framesAfterStoreZero[1]).not.toBe(framesAfterStoreZero[0]);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true });
  });

  it("RW16-1: a standing pawn with the observing store action 10 keeps its wait clip running", () => {
    locomotion.setServedMoveMultiplier(1);
    visual.animation.update(0);
    runPrivateStoreReader(7, meleeAttack, () => meleeAttack.stopNativeAction());
    const frames = Array.from({ length: 4 }, () => { visual.animation.update(.1); return visual.animation.playback?.frame; });
    expect(new Set(frames).size).toBe(4);
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 0, sameAnim: false });
    expect(meleeAttack.action()).toEqual({ process: "private-store", action: 10, targetHeld: true });
  });

  it("RW13-8 a dead pawn on the falling branch replaces Death with WaitAnimName[w] at tween 0.1, then lands on DeathWait at tween 0.2", () => {
    visual.animation.update(0);
    locomotion.die();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, looping: false });
    visual.animation.setMovementAnimationBranch("falling");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    expect(locomotion.inspection().lastPlayed.fall).toEqual({ key: "WaitAnimName[0]", clip: "Wait_Hand_MFighter" });
    visual.animation.setMovementAnimationBranch("standing");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    expect(locomotion.inspection().lastPlayed.standingWait).toEqual({ key: "DeathWaitAnimName[0]", clip: waitPoseRw2.deathWait.clip });
  });

  it("dies while running on Death, then DeathWait, and revives on Rebirth, then Wait, after the stop move sets the pawn idle", () => {
    visual.animation.update(0);
    visual.animation.setState("run");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter", looping: true });
    locomotion.die();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, frame: 0, looping: false });
    visual.animation.setState("idle");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, looping: false });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    locomotion.revive();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.revive.clip, frame: 0, looping: false });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.revive.clip, looping: false });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.reviveWait.clip, looping: true });
  });

  it("retires the construction clip gap when the death clip is the first clip that takes channel 0", () => {
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).toContain("pawn-construction-clip-untraced");
    locomotion.die();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, looping: false });
    expect(locomotion.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-construction-clip-untraced");
  });

  it("ends an attack clip and a previewed clip through AnimEnd, so the sitting pawn's PlayWaiting returns to SitWait", () => {
    visual.animation.update(0);
    locomotion.changeWaitType("sit");
    visual.animation.update(0);
    visual.animation.update(secondsPastTweenedFixtureClip);
    visual.animation.setState("attack");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Atk01_Hand_MFighter", looping: false });
    expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(0);
    visual.animation.update(secondsPastTweenedFixtureClip);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true,
      frame: nativeVisualWaitFrameOnAnimEndLeftover({ playRate: 1, tweenSeconds: 0, updateSeconds: [secondsPastTweenedFixtureClip] }) });
    visual.animation.setState("idle");
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false })).toBeNull();
    visual.animation.update(secondsPastTweenedFixtureClip);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true,
      frame: nativeVisualWaitFrameOnAnimEndLeftover({ playRate: 1, tweenSeconds: 0, updateSeconds: [secondsPastTweenedFixtureClip] }) });
    expect(locomotion.inspection().lastPlayed.playWaiting).toEqual({ key: "SitWaitAnimName[0]", clip: waitPoseRw2.sitWait.clip });
  });

  it("refuses attack, preview and run on a corpse lying on DeathWait past frame 0 until it revives", () => {
    visual.animation.update(0);
    locomotion.die();
    visual.animation.update(0);
    visual.animation.update(secondsPastTweenedFixtureClip);
    visual.animation.setState("attack");
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false }))
      .toBe("Revive the character to preview its clips.");
    visual.animation.setState("run");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    locomotion.revive();
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.revive.clip, looping: false });
    expect(clipPreview.play(localPlayer.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false })).toBeNull();
  });
});
