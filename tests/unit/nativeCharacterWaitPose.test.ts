import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { nativeVisualClips, nativeVisualFixture, nativeVisualWaitFrameOnAnimEndLeftover } from "../fixtures/nativeVisualFixture";
import { waitPoseRw2 } from "../fixtures/waitPoseRw2Fixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterMeleeAttackReferences, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import { bareHandedMeleeAttack, localPlayerAnimationOwnersOf } from "./support/nativeVisualPawnLocomotionFixture";

const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences, ...servedMFighterMeleeAttackReferences]));
const servedClips = ["Wait_Hand_MFighter", "Run_Hand_MFighter", "Walk_Hand_MFighter", "AtkWait_Hand_MFighter", "Atk01_Hand_MFighter",
  ...servedMFighterHandWaitPoseReferences.map(reference => reference.reference)];
const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const secondsPastTweenedFixtureClip = 2.2;
const poseTransitionPlayRateWithoutServedRates = 1;

describe("wait pose transitions on the local player's native character", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, clipPreview: NativeClipPreviewHub;
  let cueStarts: (string | null)[];
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); cueStarts = []; clipPreview = createNativeClipPreviewHub();
    locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
    const cueRecorder = { bindActor: () => ({ start: (clock: NativeActorClock) => { cueStarts.push(clock.clip); }, advance() {}, dispose() {} }) };
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture({ additionalClipNames: servedClips }),
      localPlayerAnimationOwners: localPlayerAnimationOwnersOf(locomotion, bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(servedWaitPosePackage))) }]]), itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined,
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
