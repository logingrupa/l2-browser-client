import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import type { NativeClipTiming } from "../../src/assets/package/nativeClipStart";
import { nativeUpdateAnimationRoundsSource } from "../../src/assets/package/nativeUpdateAnimationRounds";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

const clipName = "Synthetic_Once";
const sixtyFramesPerSecondStepSeconds = 1 / 60;

function withOnceClip(timing: NativeClipTiming, tweenSeconds: number, notifyNormalizedTimes: readonly number[], body: (playback: NativeClipPlayback) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clipName, scene);
  try {
    const animation = new Animation("Position", "position", 1, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: Math.fround(timing.durationSeconds * (timing.frameCount - 1) / timing.frameCount), value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    body(createNativeClipPlayback(group, timing, "once", tweenSeconds, otherNotifiesAt(notifyNormalizedTimes)));
  } finally { scene.dispose(); engine.dispose(); }
}

function notifyFiringsUntilCompleted(playback: NativeClipPlayback, playRate: number) {
  const firings: { update: number; eventOrdinal: number; normalizedTime: number; completed: boolean }[] = [];
  playback.play();
  for (let update = 1; !playback.completed; update += 1) {
    playback.advance(sixtyFramesPerSecondStepSeconds, playRate);
    firings.push(...playback.firedNotifiesOfLastAdvance.map(fired =>
      ({ update, eventOrdinal: fired.eventOrdinal, normalizedTime: fired.normalizedTime, completed: playback.completed })));
  }
  return firings;
}

const firedOrdinals = (playback: NativeClipPlayback) => playback.firedNotifiesOfLastAdvance.map(fired => fired.eventOrdinal);

describe(`one-shot fired notifies at the clip end (${nativeUpdateAnimationRoundsSource})`, () => {
  it("fires a notify at normalized 1.0 on the final update at play rate 2 in 60 fps steps, then stops the one-shot at its last position with AnimEnd", () => {
    const timing = { durationSeconds: 48 / 50, frameCount: 48 };
    withOnceClip(timing, 0, [1], playback => {
      expect(notifyFiringsUntilCompleted(playback, 2)).toEqual([{ update: 29, eventOrdinal: 0, normalizedTime: 1, completed: true }]);
      expect(playback.elapsedSeconds).toBe(Math.fround(1 - 1 / 48) * timing.durationSeconds);
    });
  });

  it("fires the last-key notify of 28 frames at rate 15 on completion, where the clock ends on the notify's own float32 position 1 - 1/N (RW-17b q5)", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 }, lastKeyTime = Math.fround(27 / 28), lastKeyCueSeconds = lastKeyTime * timing.durationSeconds;
    expect(lastKeyCueSeconds).toBe(1.8000000317891438);
    withOnceClip(timing, 0, [lastKeyTime], playback => {
      expect(notifyFiringsUntilCompleted(playback, 1)).toEqual([{ update: 108, eventOrdinal: 0, normalizedTime: lastKeyTime, completed: true }]);
      expect(playback.elapsedSeconds).toBe(lastKeyCueSeconds);
    });
  });

  it("fires nothing on an advance after the one-shot completed, since AnimEnd stops the channel", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 }, lastKeyTime = Math.fround(27 / 28);
    withOnceClip(timing, 0, [lastKeyTime], playback => {
      playback.play(); playback.advance(10);
      expect([playback.completed, firedOrdinals(playback)]).toEqual([true, [0]]);
      playback.play(); playback.advance(1);
      expect([playback.playing, firedOrdinals(playback), playback.elapsedSeconds]).toEqual([false, [], lastKeyTime * timing.durationSeconds]);
    });
  });

  it("clears the fired list on seek and fires a notify again whenever the position crosses it after one, since the client keeps no record of fired notifies", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 };
    withOnceClip(timing, 0, [.5], playback => {
      playback.play(); playback.advance(1);
      expect(firedOrdinals(playback)).toEqual([0]);
      playback.seek(.5);
      expect([playback.elapsedSeconds, firedOrdinals(playback)]).toEqual([.5, []]);
      playback.advance(.5);
      expect(firedOrdinals(playback)).toEqual([0]);
      playback.seek(5);
      expect([playback.elapsedSeconds, playback.completed, firedOrdinals(playback)]).toEqual([Math.fround(1 - 1 / 28) * timing.durationSeconds, true, []]);
      playback.seek(0); playback.play();
      expect([playback.elapsedSeconds, firedOrdinals(playback)]).toEqual([0, []]);
      playback.advance(1);
      expect(firedOrdinals(playback)).toEqual([0]);
    });
  });

  it("stops playing when a seek reaches the end of a one-shot clip during its tween", () => {
    withOnceClip({ durationSeconds: 28 / 15, frameCount: 28 }, .2, [], playback => {
      playback.play(); playback.advance(.05);
      playback.seek(5);
      expect(playback.completed).toBe(true);
      expect(playback.playing).toBe(false);
    });
  });
});
