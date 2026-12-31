import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { firstLoopPassAfter, loopOccurrenceSeconds } from "../../src/assets/package/clipLoopPasses";
import { createNativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import type { FiredClipNotify } from "../../src/assets/package/nativeUpdateAnimationRounds";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

const frameCount = 20, framesPerSecond = 30, loopSeconds = frameCount / framesPerSecond, passCount = 59, clip = "Fixture_Loop";

interface LoopUpdate { readonly previousElapsedSeconds: number; readonly elapsedSeconds: number; readonly fired: readonly FiredClipNotify[] }

function loopUpdatesStoppingOnNotify(notifyPosition: number): readonly LoopUpdate[] {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(clip, scene);
  try {
    const animation = new Animation("Position", "position", framesPerSecond, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: frameCount - 1, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    const playback = createNativeClipPlayback(group, { durationSeconds: loopSeconds, frameCount }, "loop", 0, otherNotifiesAt([notifyPosition]));
    playback.play(); playback.advance(notifyPosition * loopSeconds * 2);
    const updates: LoopUpdate[] = [];
    for (let pass = 0; pass < passCount; pass += 1) {
      const previousElapsedSeconds = playback.elapsedSeconds;
      playback.advance(loopSeconds * 1.25);
      updates.push({ previousElapsedSeconds, elapsedSeconds: playback.elapsedSeconds, fired: playback.firedNotifiesOfLastAdvance });
    }
    return updates;
  } finally { scene.dispose(); engine.dispose(); }
}

const passesTheDoubleFloorMisses = (cueSeconds: number, updates: readonly LoopUpdate[]) =>
  updates.filter(update => Math.floor((update.elapsedSeconds - cueSeconds) / loopSeconds) * loopSeconds + cueSeconds !== update.elapsedSeconds).length;

describe("loop passes of a cue on a loop clock that stops exactly on each fired notify (RW-19 q1 0x106bacae)", () => {
  it.each([[Math.fround(.513), 10], [Math.fround(.3), 9]] as const)("fires a notify at %f on every one of 59 passes and predicts each next pass, where the double floor misses %i", (notifyPosition, flooredMisses) => {
    const cueSeconds = notifyPosition * loopSeconds, updates = loopUpdatesStoppingOnNotify(notifyPosition);
    expect(updates.map(update => update.elapsedSeconds)).toEqual(updates.map((_, pass) => loopOccurrenceSeconds(cueSeconds, loopSeconds, pass + 1)));
    expect(passesTheDoubleFloorMisses(cueSeconds, updates)).toBe(flooredMisses);
    updates.forEach((update, pass) => {
      expect(update.fired.map(fired => [fired.eventOrdinal, fired.normalizedTime, fired.completedLoops])).toEqual([[0, notifyPosition, pass + 1]]);
      const predictedPass = firstLoopPassAfter(cueSeconds, loopSeconds, update.previousElapsedSeconds);
      expect([predictedPass, loopOccurrenceSeconds(cueSeconds, loopSeconds, predictedPass)]).toEqual([pass + 1, update.elapsedSeconds]);
    });
  });

  it("predicts the pass after a start that sits exactly on a pass, since a round collects only notifies above its old position", () => {
    const cueSeconds = Math.fround(.513) * loopSeconds, start = loopOccurrenceSeconds(cueSeconds, loopSeconds, 7);
    expect(firstLoopPassAfter(cueSeconds, loopSeconds, start)).toBe(8);
    expect(firstLoopPassAfter(cueSeconds, loopSeconds, start - 1e-9)).toBe(7);
    expect(firstLoopPassAfter(cueSeconds, loopSeconds, cueSeconds - 1e-9)).toBe(0);
    expect(firstLoopPassAfter(0, loopSeconds, 0)).toBe(1);
  });
});
