import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import type { NativeClipTiming } from "../../src/assets/package/nativeClipStart";
import { nativeUpdateAnimationRoundsSource } from "../../src/assets/package/nativeUpdateAnimationRounds";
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

function firedOfPlayback(playback: NativeClipPlayback) {
  return playback.firedNotifiesOfLastAdvance.map(fired => ({ eventOrdinal: fired.eventOrdinal, normalizedTime: fired.normalizedTime, completedLoops: fired.completedLoops }));
}

function float32Resolution(value: number): number {
  const exponent = Math.floor(Math.log2(Math.abs(value)));
  return 2 ** (exponent - 23);
}

interface NotifyTickReplay { readonly before: ExactCastTick; readonly notify: ExactCastTick; readonly next: ExactCastTick; readonly clientFiredTimes: readonly number[] }

function notifyTickReplays(): readonly (NotifyTickReplay & { readonly caseName: string; readonly clip: string })[] {
  return castGaps.notifyStops.map(stop => {
    const ticks = exactTicksOfCase(stop.case);
    const index = ticks.findIndex(tick => tick.notified && tick.tick.clip === stop.clip && tick.draw.frame === stop.notifyTimes.at(-1));
    if (index < 1) throw new Error(`No notify tick of ${stop.case} ${stop.clip} at ${stop.notifyTimes.join()}.`);
    return { caseName: stop.case, clip: stop.clip, before: ticks[index - 1]!, notify: ticks[index]!, next: ticks[index + 1]!, clientFiredTimes: stop.notifyTimes };
  });
}

describe(`native clip notify step (${nativeUpdateAnimationRoundsSource})`, () => {
  it("fires the client's notifies and stops the clip at the last one in each of the 17 notify ticks of cast-slice-ticks.jsonl, and the next tick continues from there", () => {
    const replays = notifyTickReplays();
    expect(replays).toHaveLength(17);
    for (const { caseName, clip, before, notify, next, clientFiredTimes } of replays) {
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
        expect(playback.firedNotifiesOfLastAdvance.map(fired => fired.normalizedTime), `${caseName} ${clip} fired`).toEqual(clientFiredTimes);
        advanceTick(playback, next, notify);
        const recordedResolution = next.tick.channelRate * float32Resolution(next.draw.activeTime51c) + float32Resolution(next.draw.frame);
        expect(Math.abs(playback.timeSeconds / durationSeconds - next.draw.frame), `${caseName} ${clip}`).toBeLessThanOrEqual(recordedResolution);
      });
    }
  });

  it("stops a one-shot at a notify before its end in the update that would pass the end, and only a later update reaches the end", () => {
    const timing = { durationSeconds: 24 / 30, frameCount: 24 }, notifyTime = Math.fround(1 - 1 / 24) - .0125, notifySeconds = notifyTime * timing.durationSeconds;
    withClip(timing, "once", [notifyTime], playback => {
      playback.seek(notifySeconds - .005); playback.play();
      playback.advance(.1);
      expect(playback.timeSeconds).toBe(notifySeconds);
      expect(playback.completed).toBe(false);
      expect(firedOfPlayback(playback)).toEqual([{ eventOrdinal: 0, normalizedTime: notifyTime, completedLoops: 0 }]);
      playback.advance(.1);
      expect(playback.completed).toBe(true);
      expect(firedOfPlayback(playback)).toEqual([]);
    });
  });

  it("collects every notify the update crosses against the advanced position, fires them all in list order and stops at the last one listed (0x106bab70 to 0x106babca, 0x106bacae)", () => {
    const timing = { durationSeconds: .8, frameCount: 24 }, soundTime = .39667 / timing.durationSeconds, attackItemTime = .41 / timing.durationSeconds;
    const soundSeconds = soundTime * timing.durationSeconds, attackItemSeconds = attackItemTime * timing.durationSeconds;
    withClip(timing, "once", [soundTime, attackItemTime], playback => {
      playback.seek(.395); playback.play();
      playback.advance(.41393 - .395);
      expect(playback.timeSeconds).toBe(attackItemSeconds);
      expect(firedOfPlayback(playback)).toEqual([{ eventOrdinal: 0, normalizedTime: soundTime, completedLoops: 0 }, { eventOrdinal: 1, normalizedTime: attackItemTime, completedLoops: 0 }]);
    });
    withClip(timing, "once", [attackItemTime, soundTime], playback => {
      playback.seek(.395); playback.play();
      playback.advance(.41393 - .395);
      expect(playback.timeSeconds).toBe(soundSeconds);
      expect(firedOfPlayback(playback).map(fired => fired.normalizedTime)).toEqual([attackItemTime, soundTime]);
    });
  });

  it("wraps a loop that fired nothing and carries the time left past 1 into the next round, F((position - 1) * left / (position - old)) from 0, where a notify of the next pass stops it (RW-19 q3 add02dc0, 0x106bad58 to 0x106bad6f)", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 }, notifyTime = .005;
    withClip(timing, "loop", [notifyTime], playback => {
      playback.play(); playback.seek(timing.durationSeconds - .001);
      const seekPosition = (timing.durationSeconds - .001) / timing.durationSeconds, channelRate = Math.fround(1 / timing.durationSeconds), left = Math.fround(.002);
      playback.advance(.002);
      const wrappedPosition = Math.fround(seekPosition + channelRate * left);
      const carriedLeft = Math.fround((wrappedPosition - 1) * left / (wrappedPosition - seekPosition));
      expect([playback.loopCount, playback.timeSeconds, firedOfPlayback(playback)]).toEqual([1, Math.fround(channelRate * carriedLeft) * timing.durationSeconds, []]);
      playback.seek(timing.durationSeconds - .001);
      playback.advance(.01);
      expect([playback.loopCount, playback.timeSeconds, firedOfPlayback(playback)])
        .toEqual([1, notifyTime * timing.durationSeconds, [{ eventOrdinal: 0, normalizedTime: notifyTime, completedLoops: 1 }]]);
    });
  });

  it("fires a notify at exactly 1.0 and ends the update at 0 of the next pass, since the time left at 1 is 0 (RW-19 q3 add02dc0)", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 };
    withClip(timing, "loop", [1], playback => {
      playback.play(); playback.seek(timing.durationSeconds - .001);
      playback.advance(.01);
      expect([playback.loopCount, playback.timeSeconds, firedOfPlayback(playback)]).toEqual([1, 0, [{ eventOrdinal: 0, normalizedTime: 1, completedLoops: 0 }]]);
    });
  });

  it("never fires a notify at exactly 0, since the wrap sets the position to 0 and a round only collects times above its old position (RW-19 q3 add02dc0)", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 };
    withClip(timing, "loop", [0], playback => {
      playback.play();
      const firedLoops: number[] = [];
      for (let update = 0; update < 200; update += 1) {
        playback.advance(1 / 60);
        firedLoops.push(...firedOfPlayback(playback).map(fired => fired.completedLoops));
      }
      expect(playback.loopCount).toBeGreaterThan(4);
      expect(firedLoops).toEqual([]);
    });
  });

  it("fires a looped notify exactly once on every pass, where each pass stops the loop on the notify time", () => {
    const timing = { durationSeconds: 20 / 30, frameCount: 20 }, notifyTime = .005, notifySeconds = notifyTime * timing.durationSeconds, stepSeconds = 1 / 60;
    withClip(timing, "loop", [notifyTime], playback => {
      playback.play();
      const firingLoops: number[] = [];
      while (firingLoops.length < 13 && playback.loopCount <= 12) {
        playback.advance(stepSeconds);
        const fired = firedOfPlayback(playback);
        if (fired.length > 0) { firingLoops.push(playback.loopCount); expect(playback.timeSeconds).toBe(notifySeconds); }
        expect(fired.map(firedNotify => firedNotify.completedLoops)).toEqual(fired.length > 0 ? [playback.loopCount] : []);
      }
      expect(firingLoops).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    });
  });
});
