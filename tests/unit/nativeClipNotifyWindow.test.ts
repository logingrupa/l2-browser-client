import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, nativeClipNotifyStepSource, type NativeClipPlayback, type NativeClipTiming } from "../../src/assets/package/nativeClipPlayback";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { createClipCueCursor } from "../../src/audio/clipCueCursor";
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

function clockOfPlayback(playback: NativeClipPlayback): NativeActorClock {
  return { clip: clipName, mode: "once", elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
    durationSeconds: playback.durationSeconds, playing: playback.playing, completed: playback.completed };
}

function notifyFiringsUntilCompleted(playback: NativeClipPlayback, notifyTimeSeconds: number, playRate: number) {
  const cursor = createClipCueCursor(() => [{ timeSeconds: notifyTimeSeconds }]);
  const firings: { update: number; completed: boolean }[] = [];
  playback.play(); cursor.passedCues(clockOfPlayback(playback));
  for (let update = 1; !playback.completed; update += 1) {
    playback.advance(sixtyFramesPerSecondStepSeconds, playRate);
    firings.push(...cursor.passedCues(clockOfPlayback(playback)).map(() => ({ update, completed: playback.completed })));
  }
  return firings;
}

describe(`one-shot notify window on the position after the notify step (${nativeClipNotifyStepSource})`, () => {
  it("fires a notify at normalized 1.0 on the final update at play rate 2 in 60 fps steps, where the notify step stops the position on the clip end", () => {
    const timing = { durationSeconds: 48 / 50, frameCount: 48 };
    withOnceClip(timing, 0, [1], playback => {
      const firings = notifyFiringsUntilCompleted(playback, 1 * timing.durationSeconds, 2);
      expect(firings).toEqual([{ update: 29, completed: true }]);
      expect(playback.elapsedSeconds).toBeLessThan(timing.durationSeconds);
      expect(playback.notifyElapsedSeconds).toBe(timing.durationSeconds);
    });
  });

  it("fires the last-key notify of 28 frames at rate 15 on completion, where the clock ends on the notify's own float32 position 1 - 1/N (RW-17b q5)", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 }, lastKeyTime = Math.fround(27 / 28), lastKeyCueSeconds = lastKeyTime * timing.durationSeconds;
    expect(lastKeyCueSeconds).toBe(1.8000000317891438);
    withOnceClip(timing, 0, [lastKeyTime], playback => {
      const firings = notifyFiringsUntilCompleted(playback, lastKeyCueSeconds, 1);
      expect(playback.elapsedSeconds).toBe(lastKeyCueSeconds);
      expect(firings).toEqual([{ update: 108, completed: true }]);
      expect(playback.notifyElapsedSeconds).toBe(lastKeyCueSeconds);
    });
  });

  it("holds the notify window once a clip without notifies completes, so a later advance fires nothing", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 };
    withOnceClip(timing, 0, [], playback => {
      playback.play(); playback.advance(10);
      const completedWindowSeconds = playback.notifyElapsedSeconds;
      expect(completedWindowSeconds).toBe(Math.fround(Math.fround(.001) + Math.fround(1 / timing.durationSeconds) * 10) * timing.durationSeconds);
      playback.play(); playback.advance(1);
      expect(playback.notifyElapsedSeconds).toBe(completedWindowSeconds);
    });
  });

  it("moves the notify window to the clamped elapsed on seek and restart, and to the native last position when a seek completes the clip", () => {
    const timing = { durationSeconds: 28 / 15, frameCount: 28 };
    withOnceClip(timing, 0, [], playback => {
      playback.seek(.5); expect(playback.notifyElapsedSeconds).toBe(.5);
      playback.seek(5); expect(playback.notifyElapsedSeconds).toBe(Math.fround(1 - 1 / 28) * timing.durationSeconds);
      playback.restart(); expect(playback.notifyElapsedSeconds).toBe(0);
    });
  });

  it("stops playing when a seek reaches the end of a one-shot clip during its tween", () => {
    withOnceClip({ durationSeconds: 28 / 15, frameCount: 28 }, .2, [], playback => {
      playback.play(); playback.advanceTween(.05);
      playback.seek(5);
      expect(playback.completed).toBe(true);
      expect(playback.playing).toBe(false);
    });
  });
});
