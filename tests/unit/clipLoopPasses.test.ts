import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { firstLoopPassAfter, lastLoopPassAtOrBefore, loopOccurrenceSeconds } from "../../src/assets/package/clipLoopPasses";
import { createNativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { nativeSoundEventsBetween } from "../../src/assets/package/nativeEventAudio";
import { createClipCueCursor } from "../../src/audio/clipCueCursor";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

const frameCount = 20, framesPerSecond = 30, loopSeconds = frameCount / framesPerSecond, passCount = 59, clip = "Fixture_Loop";

interface LoopUpdate { readonly previousElapsedSeconds: number; readonly elapsedSeconds: number; readonly clock: NativeActorClock }

function loopUpdatesStoppingOnNotify(notifyPosition: number): readonly LoopUpdate[] {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clip, scene);
  try {
    const animation = new Animation("Position", "position", framesPerSecond, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: frameCount - 1, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    const playback = createNativeClipPlayback(group, { durationSeconds: loopSeconds, frameCount }, "loop", 0, otherNotifiesAt([notifyPosition]));
    const clock = (): NativeActorClock => ({ clip, mode: "loop", elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
      durationSeconds: loopSeconds, playing: playback.playing, completed: playback.completed });
    playback.play(); playback.advance(notifyPosition * loopSeconds * 2);
    const updates: LoopUpdate[] = [];
    for (let pass = 0; pass < passCount; pass += 1) {
      const previousElapsedSeconds = playback.elapsedSeconds;
      playback.advance(loopSeconds * 1.25);
      updates.push({ previousElapsedSeconds, elapsedSeconds: playback.elapsedSeconds, clock: clock() });
    }
    return updates;
  } finally { scene.dispose(); engine.dispose(); }
}

const passesTheDoubleFloorMisses = (cueSeconds: number, updates: readonly LoopUpdate[]) =>
  updates.filter(update => Math.floor((update.elapsedSeconds - cueSeconds) / loopSeconds) * loopSeconds + cueSeconds !== update.elapsedSeconds).length;

describe("loop passes of a cue on a loop clock that stops exactly on each crossed notify (RW-17b q5 0x106bacae)", () => {
  it.each([[Math.fround(.513), 10], [Math.fround(.3), 9]] as const)("finds every one of 59 passes of a notify at %f, where the double floor misses %i", (notifyPosition, flooredMisses) => {
    const cueSeconds = notifyPosition * loopSeconds, updates = loopUpdatesStoppingOnNotify(notifyPosition);
    expect(updates.map(update => update.elapsedSeconds)).toEqual(updates.map((_, pass) => loopOccurrenceSeconds(cueSeconds, loopSeconds, pass + 1)));
    expect(passesTheDoubleFloorMisses(cueSeconds, updates)).toBe(flooredMisses);
    const event = { clip, timeSeconds: cueSeconds, sound: "Fixture.Sound", resolvedFile: "audio/fixture.wav" };
    const cursor = createClipCueCursor(() => [{ timeSeconds: cueSeconds }]);
    cursor.passedCues({ ...updates[0]!.clock, elapsedSeconds: updates[0]!.previousElapsedSeconds, notifyElapsedSeconds: updates[0]!.previousElapsedSeconds });
    for (const update of updates) {
      expect(nativeSoundEventsBetween([event], clip, update.previousElapsedSeconds, update.elapsedSeconds, loopSeconds).map(found => found.elapsedSeconds))
        .toEqual([update.elapsedSeconds]);
      const first = firstLoopPassAfter(cueSeconds, loopSeconds, update.previousElapsedSeconds, false);
      expect(lastLoopPassAtOrBefore(cueSeconds, loopSeconds, update.elapsedSeconds)).toBe(first);
      expect(cursor.passedCues(update.clock).map(passed => passed.offsetSeconds)).toEqual([0]);
    }
  });

  it("counts a cue that starts exactly on the window start only when the start is included", () => {
    const cueSeconds = Math.fround(.513) * loopSeconds, start = loopOccurrenceSeconds(cueSeconds, loopSeconds, 7);
    expect(firstLoopPassAfter(cueSeconds, loopSeconds, start, true)).toBe(7);
    expect(firstLoopPassAfter(cueSeconds, loopSeconds, start, false)).toBe(8);
    expect(lastLoopPassAtOrBefore(cueSeconds, loopSeconds, cueSeconds - 1e-9)).toBe(-1);
  });
});
