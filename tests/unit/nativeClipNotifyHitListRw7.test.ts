import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipNotify, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { createClipCueCursor } from "../../src/audio/clipCueCursor";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";

const clip = "Fixture_Shots", timing = { durationSeconds: 1, frameCount: 30 }, tweenZeroStart = Math.fround(.001);
const notifyAt = (normalizedTime: number, hitListRole: NativeClipNotify["hitListRole"]): NativeClipNotify => ({ normalizedTime: Math.fround(normalizedTime), hitListRole });
const storedPositionAfter = (position: number, deltaSeconds: number) => Math.fround(position + Math.fround(1 / timing.durationSeconds) * Math.fround(deltaSeconds));

function withOneShot(notifies: readonly NativeClipNotify[], body: (playback: NativeClipPlayback, clock: () => NativeActorClock) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clip, scene);
  try {
    const animation = new Animation("Position", "position", timing.frameCount, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: timing.frameCount - 1, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    const playback = createNativeClipPlayback(group, timing, "once", 0, notifies);
    playback.play();
    body(playback, () => ({ clip, mode: "once", elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
      durationSeconds: playback.durationSeconds, playing: playback.playing, completed: playback.completed }));
  } finally { scene.dispose(); engine.dispose(); }
}

describe("the UpdateAnimation hit list keeps one AttackShot and drops BoneScale notifies (0x106babd4 to 0x106bac51, RW-7 q6)", () => {
  it("does not stop on a crossed BoneScale notify or drop the rest of the update", () => {
    withOneShot([notifyAt(.3, "bone-scale")], playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(storedPositionAfter(tweenZeroStart, .5) * timing.durationSeconds);
    });
    withOneShot([notifyAt(.3, "other")], playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(Math.fround(.3) * timing.durationSeconds);
    });
  });

  it("ends the update on the last kept notify in list order when a BoneScale is listed after it", () => {
    withOneShot([notifyAt(.2, "other"), notifyAt(.4, "bone-scale")], playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(Math.fround(.2) * timing.durationSeconds);
      expect(playback.notifyElapsedSeconds).toBe(Math.fround(.2) * timing.durationSeconds);
    });
  });

  it("fires only the first of two AttackShots an update crosses and stops there, so the second fires on a later update", () => {
    const [firstShot, secondShot] = [notifyAt(.2, "attack-shot"), notifyAt(.3, "attack-shot")];
    withOneShot([firstShot, secondShot], (playback, clock) => {
      const cursor = createClipCueCursor(() => [firstShot, secondShot].map(shot => ({ timeSeconds: shot.normalizedTime * timing.durationSeconds })));
      cursor.passedCues(clock());
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(firstShot.normalizedTime * timing.durationSeconds);
      expect(cursor.passedCues(clock()).map(passed => passed.cue.timeSeconds)).toEqual([firstShot.normalizedTime * timing.durationSeconds]);
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(secondShot.normalizedTime * timing.durationSeconds);
      expect(cursor.passedCues(clock()).map(passed => passed.cue.timeSeconds)).toEqual([secondShot.normalizedTime * timing.durationSeconds]);
    });
  });

  it("drops a second AttackShot in list order from the hit list, so the position moves past it to a later kept notify", () => {
    withOneShot([notifyAt(.2, "attack-shot"), notifyAt(.3, "attack-shot"), notifyAt(.4, "other")], playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(Math.fround(.4) * timing.durationSeconds);
    });
  });
});

describe("a notify list out of time order, as 1366 of the 3759 client clips with notifies have (SpAtk01_1HS_FDarkElf lists 0.6067 before 0.5933)", () => {
  it("moves the position back to the last listed notify but keeps the one-shot notify window at the highest fired time, so a cue cursor fires each cue once", () => {
    const [listedFirst, listedSecond] = [notifyAt(.606666624546051, "other"), notifyAt(.59333336353302, "other")];
    withOneShot([listedFirst, listedSecond], (playback, clock) => {
      const cursor = createClipCueCursor(() => [listedFirst, listedSecond].map(notify => ({ timeSeconds: notify.normalizedTime * timing.durationSeconds })));
      cursor.passedCues(clock());
      playback.advance(.5); playback.advance(.2);
      expect(playback.timeSeconds).toBe(listedSecond.normalizedTime * timing.durationSeconds);
      expect(playback.notifyElapsedSeconds).toBe(listedFirst.normalizedTime * timing.durationSeconds);
      expect(cursor.passedCues(clock())).toHaveLength(2);
      playback.advance(.005);
      expect(playback.notifyElapsedSeconds).toBe(listedFirst.normalizedTime * timing.durationSeconds);
      expect(cursor.passedCues(clock())).toEqual([]);
    });
  });
});
