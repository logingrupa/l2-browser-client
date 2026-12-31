import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { tweenZeroStartPosition } from "../../src/assets/package/nativeClipPlayback";
import {
  nativeVisualClips, nativeVisualClipTiming, nativeVisualFixture, nativeVisualFixtureFramesPerSecond, nativeVisualOneShotEndSeconds,
  nativeVisualWaitFrameOnAnimEndLeftover,
} from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import type { PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import type { MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import {
  bareHandedLocalPlayerLocomotion, bareHandedMeleeAttack, localPlayerAnimationOwnersOf, nativeVisualHandFamilyReferences, withNativeVisualHandFamilies,
} from "./support/nativeVisualPawnLocomotionFixture";

const initial: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const pacedAttack = { rate: 2, tweenSeconds: .5, loop: false };
const loopedCastClip = { rate: 1, tweenSeconds: 0, loop: true };
const castMidClip = nativeVisualClips.death;
const tweenZeroLoopStartSeconds = tweenZeroStartPosition("loop") * nativeVisualClipTiming.durationSeconds;
const castMidReference = { key: "CastMidAnimName[0]", line: 7, reference: castMidClip, selectionPath: "base-class-direct-getter", status: "exact",
  matchingExportedClips: [{ name: castMidClip }] };

describe("paced native clip preview handed back to the pawn locomotion owner", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, meleeAttack: MeleeAttackAnimation;
  const hub = createNativeClipPreviewHub();
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const asset = withNativeVisualHandFamilies(await nativeVisualFixture(), [...nativeVisualHandFamilyReferences, castMidReference]);
    locomotion = bareHandedLocalPlayerLocomotion(asset);
    meleeAttack = bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(asset));
    visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: localPlayerAnimationOwnersOf(locomotion, meleeAttack) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    await visual.ready;
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("holds the first frame for the tween, plays at the rate, then runs the served wait on the time left in the clip-end tick (RW-20 q2)", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttack)).toBeNull();
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, frame: 0, playing: true });
    visual.animation.update(.25);
    expect(visual.sourceClock()?.elapsedSeconds).toBeCloseTo(.5);
    visual.animation.update(.75);
    expect(hub.previewing(initial.id)).toBeNull();
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, elapsedSeconds: nativeVisualOneShotEndSeconds, completed: true });
    const waitFrame = nativeVisualWaitFrameOnAnimEndLeftover({ playRate: pacedAttack.rate, tweenSeconds: pacedAttack.tweenSeconds, updateSeconds: [.5, .25, .75] });
    expect(waitFrame).toBeGreaterThan(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true, frame: waitFrame });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true, frame: waitFrame });
  });

  it(`keeps a looped preview clip playing past its duration as the preview, counted from the tween 0 loop start of PlayAnim 0x106b2fa0 (rea-deliveries/20261231-notify-edges-rw19 q2.json)`, () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, { ...pacedAttack, tweenSeconds: 0, loop: true })).toBeNull();
    visual.animation.update(1.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: true, playing: true });
    expect(hub.previewing(initial.id)).toBe(nativeVisualClips.attack);
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, completed: false,
      elapsedSeconds: expect.closeTo(3 + tweenZeroLoopStartSeconds, 6) });
  });

  it("resumes the requested run through the pawn owner and refuses an unlisted clip", () => {
    expect(hub.play(initial.id, "Native_Missing", pacedAttack)).toBe("Native_Missing is not a clip of this package.");
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttack)).toBeNull();
    visual.animation.setState("run"); visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
    expect(hub.previewClock(initial.id)).toBeNull();
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttack)).toBeNull();
    visual.animation.update(1.5); visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
  });

  it("keeps a magic-canceled clip that names no cast slot on channel 0 until the next pawn tick plays the standing wait (RW-9 q3)", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, loopedCastClip)).toBeNull();
    visual.animation.update(.1);
    hub.magicCancel(initial.id);
    expect(hub.previewing(initial.id)).toBeNull();
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.attack);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(locomotion.inspection().lastPlayed).toMatchObject({ standingWait: { clip: nativeVisualClips.idle }, magicCancelWait: null });
  });

  it("plays the current wait at once with tween 0, from the tween 0 loop start of PlayAnim 0x106b2fa0, when channel 0 plays the CastMid name of the current weapon type, and nothing when idle", () => {
    hub.magicCancel(initial.id);
    expect(locomotion.inspection().lastPlayed.magicCancelWait).toBeNull();
    expect(hub.play(initial.id, castMidClip, loopedCastClip)).toBeNull();
    visual.animation.update(.1);
    hub.magicCancel(initial.id);
    expect(hub.previewing(initial.id)).toBeNull();
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true,
      frame: tweenZeroLoopStartSeconds * nativeVisualFixtureFramesPerSecond });
    expect(locomotion.inspection().lastPlayed.magicCancelWait).toEqual({ key: "WaitAnimName[0]", clip: nativeVisualClips.idle });
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.idle);
  });

  it("draws no sword attack after a cancel that lands before the first native tick of the attack, as MagicCancel clears the action (RW-9 q3)", () => {
    visual.animation.setState("attack");
    expect(meleeAttack.action()).toMatchObject({ process: "SwordAttackProcess", attackState: 1 });
    hub.magicCancel(initial.id);
    expect(meleeAttack.action()).toEqual(idleMeleeAttackAction);
    visual.animation.update(.05);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });

  it("cuts a melee attack clip on the cancel so the next pawn tick plays the standing wait, as MagicCancel clears the action with no clip (RW-9 q3)", () => {
    visual.animation.setState("attack");
    visual.animation.update(.05);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.attack);
    hub.magicCancel(initial.id);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.attack);
    visual.animation.update(.05);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });
});
