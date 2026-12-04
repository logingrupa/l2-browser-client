import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import { keepSequenceAfterClip } from "../../src/animation/actorClipPlayback";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";

const initial: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const pacedAttackFollowedByLoopedWait = { rate: 2, tweenSeconds: .5, loop: false, followedBy: { clip: nativeVisualClips.idle, rate: 1, tweenSeconds: .25 } };

describe("paced native clip with a looped follower", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual;
  const hub = createNativeClipPreviewHub();
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    visual = nativeCharacterFactory(new Map([["fixture", { asset: await nativeVisualFixture(), clips: nativeVisualClips }]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    await visual.ready;
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("holds the first frame for the tween, plays at the rate, then loops the follower with its tween", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttackFollowedByLoopedWait)).toBeNull();
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, frame: 0, playing: true });
    visual.animation.update(.25);
    expect(visual.sourceClock()?.elapsedSeconds).toBeCloseTo(.5);
    visual.animation.update(.75);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true, frame: 0 });
    expect(hub.previewing(initial.id)).toBeNull();
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, elapsedSeconds: 2, completed: true });
    visual.animation.update(.25);
    expect(visual.sourceClock()?.elapsedSeconds).toBe(0);
  });

  it("keeps the finished clip's sequence instead of a follower when the follower name is None, as APawn::PlayAnim refuses it", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, { ...pacedAttackFollowedByLoopedWait, tweenSeconds: 0, followedBy: keepSequenceAfterClip })).toBeNull();
    visual.animation.update(1.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: false });
    expect(hub.previewing(initial.id)).toBeNull();
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, completed: true });
    visual.animation.update(1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.attack);
  });

  it("keeps a looped preview clip playing past its duration as the preview, without starting its follower", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, { ...pacedAttackFollowedByLoopedWait, tweenSeconds: 0, loop: true })).toBeNull();
    visual.animation.update(1.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: true, playing: true });
    expect(hub.previewing(initial.id)).toBe(nativeVisualClips.attack);
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, elapsedSeconds: 3, completed: false });
  });

  it("resumes a requested non-idle state instead of the follower and refuses an unlisted follower", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, { ...pacedAttackFollowedByLoopedWait, followedBy: { clip: "Native_Missing", rate: 1, tweenSeconds: 0 } }))
      .toBe("Native_Missing is not a clip of this package.");
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttackFollowedByLoopedWait)).toBeNull();
    visual.animation.setState("run");
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
    expect(hub.previewClock(initial.id)).toBeNull();
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttackFollowedByLoopedWait)).toBeNull();
    visual.animation.update(1.5);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
  });
});
