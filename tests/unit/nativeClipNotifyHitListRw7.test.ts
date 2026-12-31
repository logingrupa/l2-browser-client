import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import type { NativeClipNotify } from "../../src/assets/package/nativeUpdateAnimationRounds";

const clip = "Fixture_Shots", timing = { durationSeconds: 1, frameCount: 30 }, tweenZeroStart = Math.fround(.001);
const storedPositionAfter = (position: number, deltaSeconds: number) => Math.fround(position + Math.fround(1 / timing.durationSeconds) * Math.fround(deltaSeconds));

function notifiesOf(roles: readonly (readonly [number, NativeClipNotify["hitListRole"]])[]): readonly NativeClipNotify[] {
  return roles.map(([normalizedTime, hitListRole], eventOrdinal) => ({ normalizedTime: Math.fround(normalizedTime), hitListRole, eventOrdinal }));
}

const firedOrdinals = (playback: NativeClipPlayback) => playback.firedNotifiesOfLastAdvance.map(fired => fired.eventOrdinal);

function withOneShot(notifies: readonly NativeClipNotify[], body: (playback: NativeClipPlayback) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clip, scene);
  try {
    const animation = new Animation("Position", "position", timing.frameCount, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: timing.frameCount - 1, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    const playback = createNativeClipPlayback(group, timing, "once", 0, notifies);
    playback.play();
    body(playback);
  } finally { scene.dispose(); engine.dispose(); }
}

describe("the UpdateAnimation hit list keeps one AttackShot and drops BoneScale notifies (0x106babd4 to 0x106bac51, RW-7 q6)", () => {
  it("does not stop on a crossed BoneScale notify, fire it or drop the rest of the update", () => {
    withOneShot(notifiesOf([[.3, "bone-scale"]]), playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(storedPositionAfter(tweenZeroStart, .5) * timing.durationSeconds);
      expect(firedOrdinals(playback)).toEqual([]);
    });
    withOneShot(notifiesOf([[.3, "other"]]), playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(Math.fround(.3) * timing.durationSeconds);
      expect(firedOrdinals(playback)).toEqual([0]);
    });
  });

  it("ends the update on the last kept notify in list order when a BoneScale is listed after it", () => {
    withOneShot(notifiesOf([[.2, "other"], [.4, "bone-scale"]]), playback => {
      playback.advance(.5);
      expect(playback.timeSeconds).toBe(Math.fround(.2) * timing.durationSeconds);
      expect(firedOrdinals(playback)).toEqual([0]);
    });
  });

  it("fires only the first of two AttackShots an update crosses and stops there, so the second fires on a later update", () => {
    withOneShot(notifiesOf([[.2, "attack-shot"], [.3, "attack-shot"]]), playback => {
      playback.advance(.5);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([Math.fround(.2) * timing.durationSeconds, [0]]);
      playback.advance(.5);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([Math.fround(.3) * timing.durationSeconds, [1]]);
    });
  });

  it("drops a second AttackShot in list order from the hit list, so the position moves past it to a later kept notify", () => {
    withOneShot(notifiesOf([[.2, "attack-shot"], [.3, "attack-shot"], [.4, "other"]]), playback => {
      playback.advance(.5);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([Math.fround(.4) * timing.durationSeconds, [0, 2]]);
    });
  });
});

describe("a notify list out of time order, as 1724 of the 4418 client clips with notifies have (RW-19 q1 f7ab1e4c, out-of-order-clips.json) (SpAtk01_1HS_FDarkElf lists 0.6067 before 0.5933)", () => {
  it("moves the position back to the last listed notify and fires the earlier-listed later notify again once the position crosses it, since the client keeps no record of fired notifies (RW-19 q1)", () => {
    const notifies = notifiesOf([[.606666624546051, "other"], [.59333336353302, "other"]]);
    const [listedFirst, listedSecond] = notifies.map(notify => notify.normalizedTime * timing.durationSeconds);
    withOneShot(notifies, playback => {
      playback.advance(.5);
      expect(firedOrdinals(playback)).toEqual([]);
      playback.advance(.2);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([listedSecond, [0, 1]]);
      playback.advance(.005);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([storedPositionAfter(notifies[1]!.normalizedTime, .005) * timing.durationSeconds, []]);
      playback.advance(.01);
      expect([playback.timeSeconds, firedOrdinals(playback)]).toEqual([listedFirst, [0]]);
    });
  });
});
