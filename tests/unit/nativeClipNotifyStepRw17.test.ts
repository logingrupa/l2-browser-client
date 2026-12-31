import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, nativeClipNotifyStepSource, type NativeClipPlayback, type NativeClipTiming } from "../../src/assets/package/nativeClipPlayback";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { createClipCueCursor } from "../../src/audio/clipCueCursor";
import { castGaps, castSlicePlans, clipSecondsOfSequence, exactTicksOfCase, sequenceOfPlan, type ExactCastTick } from "./support/rw17CastSliceFixture";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

const clipName = "Synthetic_Notified";

function withClip(timing: NativeClipTiming, mode: "loop" | "once", notifyNormalizedTimes: readonly number[], body: (playback: NativeClipPlayback) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clipName, scene);
  try {
    const animation = new Animation("Position", "position", 1, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: Math.fround(timing.durationSeconds * (timing.frameCount - 1) / timing.frameCount), value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    body(createNativeClipPlayback(group, timing, mode, 0, otherNotifiesAt(notifyNormalizedTimes)));
  } finally { scene.dispose(); engine.dispose(); }
}

function clockOfPlayback(playback: NativeClipPlayback, mode: "loop" | "once"): NativeActorClock {
  return { clip: clipName, mode, elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
    durationSeconds: playback.durationSeconds, playing: playback.playing, completed: playback.completed };
}

function float32Resolution(value: number): number {
  const exponent = Math.floor(Math.log2(Math.abs(value)));
  return 2 ** (exponent - 23);
}

interface NotifyTickReplay { readonly before: ExactCastTick; readonly notify: ExactCastTick; readonly next: ExactCastTick }

function notifyTickReplays(): readonly (NotifyTickReplay & { readonly caseName: string; readonly clip: string })[] {
  return castGaps.notifyStops.map(stop => {
    const ticks = exactTicksOfCase(stop.case);
    const index = ticks.findIndex(tick => tick.notified && tick.tick.clip === stop.clip && tick.draw.frame === stop.notifyTimes.at(-1));
    if (index < 1) throw new Error(`No notify tick of ${stop.case} ${stop.clip} at ${stop.notifyTimes.join()}.`);
    return { caseName: stop.case, clip: stop.clip, before: ticks[index - 1]!, notify: ticks[index]!, next: ticks[index + 1]! };
  });
}

describe(`native clip notify step (${nativeClipNotifyStepSource})`, () => {
  it("stops the clip at the notify time in each of the 17 notify ticks of cast-slice-ticks.jsonl, and the next tick continues from there", () => {
    const replays = notifyTickReplays();
    expect(replays).toHaveLength(17);
    for (const { caseName, clip, before, notify, next } of replays) {
      const sequence = sequenceOfPlan(castSlicePlans[caseName]!, clip), durationSeconds = clipSecondsOfSequence(sequence);
      const notifyNormalizedTimes = sequence.notifies.map(([normalizedTime]) => normalizedTime);
      const deltaSecondsOf = (tick: ExactCastTick, previous: ExactCastTick) => tick.draw.activeTime51c - previous.draw.activeTime51c;
      const advanceTick = (playback: NativeClipPlayback, tick: ExactCastTick, previous: ExactCastTick) =>
        playback.advance(deltaSecondsOf(tick, previous), tick.tick.channelRate * durationSeconds);
      withClip({ durationSeconds, frameCount: sequence.frames }, "once", notifyNormalizedTimes, playback => {
        playback.seek(before.draw.frame * durationSeconds); playback.play();
        const unstoppedFrame = before.draw.frame + notify.tick.channelRate * deltaSecondsOf(notify, before);
        advanceTick(playback, notify, before);
        expect(unstoppedFrame, `${caseName} ${clip}`).toBeGreaterThan(notify.draw.frame);
        expect(Math.fround(playback.timeSeconds / durationSeconds), `${caseName} ${clip}`).toBe(notify.draw.frame);
        expect(playback.notifyElapsedSeconds).toBe(playback.timeSeconds);
        advanceTick(playback, next, notify);
        const recordedResolution = next.tick.channelRate * float32Resolution(next.draw.activeTime51c) + float32Resolution(next.draw.frame);
        expect(Math.abs(playback.timeSeconds / durationSeconds - next.draw.frame), `${caseName} ${clip}`).toBeLessThanOrEqual(recordedResolution);
      });
    }
  });

  it("stops a one-shot at a notify before its end in the update that would pass the end, and only a later update reaches the end", () => {
    const timing = { durationSeconds: 24 / 30, frameCount: 24 }, notifyTime = Math.fround(1 - 1 / 24) - .0125, notifySeconds = notifyTime * timing.durationSeconds;
    withClip(timing, "once", [notifyTime], playback => {
      const cursor = createClipCueCursor(() => [{ timeSeconds: notifySeconds }]);
      playback.seek(notifySeconds - .005); playback.play(); cursor.passedCues(clockOfPlayback(playback, "once"));
      playback.advance(.1);
      expect(playback.timeSeconds).toBe(notifySeconds);
      expect(playback.completed).toBe(false);
      expect(cursor.passedCues(clockOfPlayback(playback, "once"))).toHaveLength(1);
      playback.advance(.1);
      expect(playback.completed).toBe(true);
      expect(cursor.passedCues(clockOfPlayback(playback, "once"))).toEqual([]);
    });
  });

  it("collects every notify the update crosses against the advanced position, fires them all and stops at the last one in list order (0x106bab70 to 0x106babca, 0x106bacae)", () => {
    const timing = { durationSeconds: .8, frameCount: 24 }, soundTime = .39667 / timing.durationSeconds, attackItemTime = .41 / timing.durationSeconds;
    const soundSeconds = soundTime * timing.durationSeconds, attackItemSeconds = attackItemTime * timing.durationSeconds;
    withClip(timing, "once", [soundTime, attackItemTime], playback => {
      const cursor = createClipCueCursor(() => [{ timeSeconds: soundSeconds }, { timeSeconds: attackItemSeconds }]);
      playback.seek(.395); playback.play(); cursor.passedCues(clockOfPlayback(playback, "once"));
      playback.advance(.41393 - .395);
      expect(playback.timeSeconds).toBe(attackItemSeconds);
      expect(cursor.passedCues(clockOfPlayback(playback, "once")).map(passed => passed.cue.timeSeconds)).toEqual([soundSeconds, attackItemSeconds]);
    });
    withClip(timing, "once", [attackItemTime, soundTime], playback => {
      playback.seek(.395); playback.play();
      playback.advance(.41393 - .395);
      expect(playback.timeSeconds).toBe(soundSeconds);
    });
  });

  it("wraps a loop and carries the rest of its float32 position into the next round when no notify fired, where a notify of the next pass stops it (RW-17b q5)", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 }, notifyTime = .005;
    withClip(timing, "loop", [notifyTime], playback => {
      playback.play(); playback.seek(timing.durationSeconds - .001);
      const seekPosition = (timing.durationSeconds - .001) / timing.durationSeconds, channelRate = Math.fround(1 / timing.durationSeconds);
      playback.advance(.002);
      const carriedPosition = Math.fround(Math.fround(Math.fround(seekPosition + channelRate * Math.fround(.002)) - 1));
      expect([playback.loopCount, playback.timeSeconds]).toEqual([1, carriedPosition * timing.durationSeconds]);
      playback.seek(timing.durationSeconds - .001);
      playback.advance(.01);
      expect([playback.loopCount, playback.timeSeconds]).toEqual([1, notifyTime * timing.durationSeconds]);
    });
  });

  it("wraps a loop to its start with nothing carried when a notify at the clip end fires", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 };
    withClip(timing, "loop", [1], playback => {
      playback.play(); playback.seek(timing.durationSeconds - .001);
      playback.advance(.01);
      expect([playback.loopCount, playback.timeSeconds]).toEqual([1, 0]);
    });
  });

  it("fires a looped notify exactly once on every pass, where each pass stops the loop on the notify time", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 }, notifyTime = .005, notifySeconds = notifyTime * timing.durationSeconds, stepSeconds = 1 / 60;
    withClip(timing, "loop", [notifyTime], playback => {
      const cursor = createClipCueCursor(() => [{ timeSeconds: notifySeconds }]);
      playback.play(); cursor.passedCues(clockOfPlayback(playback, "loop"));
      const firingLoops: number[] = [];
      while (firingLoops.length < 13 && playback.loopCount <= 12) {
        playback.advance(stepSeconds);
        const fired = cursor.passedCues(clockOfPlayback(playback, "loop"));
        if (fired.length > 0) { firingLoops.push(playback.loopCount); expect(playback.timeSeconds).toBe(notifySeconds); }
        expect(fired.length).toBeLessThanOrEqual(1);
      }
      expect(firingLoops).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });
});
