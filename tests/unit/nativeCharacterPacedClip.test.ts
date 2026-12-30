import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import type { PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { withNativeVisualHandFamilies, bareHandedLocalPlayerAnimationOwners, bareHandedLocalPlayerLocomotion } from "./support/nativeVisualPawnLocomotionFixture";

const initial: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const pacedAttack = { rate: 2, tweenSeconds: .5, loop: false };
const loopedCastClip = { rate: 1, tweenSeconds: 0, loop: true };

describe("paced native clip preview handed back to the pawn locomotion owner", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation;
  const hub = createNativeClipPreviewHub();
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    const asset = withNativeVisualHandFamilies(await nativeVisualFixture());
    locomotion = bareHandedLocalPlayerLocomotion(asset);
    visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: bareHandedLocalPlayerAnimationOwners(asset, locomotion) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms, undefined, undefined, hub)(scene, initial);
    await visual.ready;
  });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  it("holds the first frame for the tween, plays at the rate, then lets the next pawn tick play the served wait", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, pacedAttack)).toBeNull();
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, frame: 0, playing: true });
    visual.animation.update(.25);
    expect(visual.sourceClock()?.elapsedSeconds).toBeCloseTo(.5);
    visual.animation.update(.75);
    expect(hub.previewing(initial.id)).toBeNull();
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, elapsedSeconds: 2, completed: true });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true, frame: 0 });
  });

  it("keeps a looped preview clip playing past its duration as the preview", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, { ...pacedAttack, tweenSeconds: 0, loop: true })).toBeNull();
    visual.animation.update(1.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.attack, looping: true, playing: true });
    expect(hub.previewing(initial.id)).toBe(nativeVisualClips.attack);
    expect(hub.previewClock(initial.id)).toMatchObject({ clip: nativeVisualClips.attack, elapsedSeconds: 3, completed: false });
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

  it("keeps a magic-canceled cast clip on channel 0 until the next pawn tick plays the standing wait on next-movement-update", () => {
    expect(hub.play(initial.id, nativeVisualClips.attack, loopedCastClip)).toBeNull();
    visual.animation.update(.1);
    hub.endClipPreview(initial.id, "next-movement-update");
    expect(hub.previewing(initial.id)).toBeNull();
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.attack);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(locomotion.inspection().lastPlayed).toMatchObject({ standingWait: { clip: nativeVisualClips.idle }, magicStopWait: null });
  });

  it("plays the current wait at once from the pawn owner on magic-stop-wait and hands nothing back once the preview ended", () => {
    hub.endClipPreview(initial.id, "magic-stop-wait");
    expect(locomotion.inspection().lastPlayed.magicStopWait).toBeNull();
    expect(hub.play(initial.id, nativeVisualClips.attack, loopedCastClip)).toBeNull();
    visual.animation.update(.1);
    hub.endClipPreview(initial.id, "magic-stop-wait");
    expect(hub.previewing(initial.id)).toBeNull();
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true, frame: 0 });
    expect(locomotion.inspection().lastPlayed.magicStopWait).toEqual({ key: "WaitAnimName[0]", clip: nativeVisualClips.idle });
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.idle);
  });
});
