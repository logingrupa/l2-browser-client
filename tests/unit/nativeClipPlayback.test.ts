import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { AnimationKeyInterpolation } from "@babylonjs/core/Animations/animationKey";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { nativeSoundEventsBetween, type NativeSoundEvent } from "../../src/assets/package/nativeEventAudio";

function withGroup(name: string, body: (group: AnimationGroup) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(name, scene);
  try { body(group); } finally { scene.dispose(); engine.dispose(); }
}

function evaluatedLoopValue(animation: Animation, timeSeconds: number, durationSeconds: number): unknown {
  const keys = animation.getKeys(), first = keys[0]!, last = keys.at(-1)!;
  const frame = ((timeSeconds % durationSeconds) + durationSeconds) % durationSeconds * animation.framePerSecond;
  if (keys.length === 1 || frame <= first.frame) return first.value;
  if (frame <= last.frame) return animation.evaluate(frame);
  const end = durationSeconds * animation.framePerSecond;
  if (end <= last.frame) return last.value;
  const fraction = (frame - last.frame) / (end - last.frame);
  if (last.value instanceof Quaternion) return Quaternion.Slerp(last.value, first.value, fraction);
  if (last.value instanceof Vector3) return Vector3.Lerp(last.value, first.value, fraction);
  return last.value + (first.value - last.value) * fraction;
}

function evaluatedOnceValue(animation: Animation, timeSeconds: number, durationSeconds: number): unknown {
  const keys = animation.getKeys(), first = keys[0]!, last = keys.at(-1)!;
  const frame = Math.max(0, Math.min(timeSeconds, durationSeconds)) * animation.framePerSecond;
  if (keys.length === 1 || frame <= first.frame) return first.value;
  return frame >= last.frame ? last.value : animation.evaluate(frame);
}

function comparable(value: unknown): unknown {
  return value instanceof Vector3 || value instanceof Quaternion ? value.asArray() : value;
}

function sparseNativeChannels() {
  const position = new Animation("Position", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
  position.setKeys([0, 7, 8, 21, 40].map((frame, index) => ({ frame, value: new Vector3(index * 1.37, -index * .21, index * index * .013) })));
  const rotation = new Animation("Rotation", "rotationQuaternion", 30, Animation.ANIMATIONTYPE_QUATERNION);
  rotation.setKeys([0, 3, 19, 44].map((frame, index) => ({ frame, value: Quaternion.RotationAxis(new Vector3(.3, 1, .2).normalize(), index * .91) })));
  const weight = new Animation("Weight", "influence", 30, Animation.ANIMATIONTYPE_FLOAT);
  weight.setKeys([{ frame: 2, value: .25 }, { frame: 30, value: .75 }]);
  const held = new Animation("Held", "scaling", 30, Animation.ANIMATIONTYPE_VECTOR3);
  held.setKeys([{ frame: 0, value: new Vector3(1, 2, 3) }]);
  return [position, rotation, weight, held];
}

const sampleTimes = [0, .01, .2333, .2667, .7, 1.4666, 1.47, 1.49, 1.5, 3.2, .1, 2.9, 1.0001, 0, 4.4, .05];

describe("native UE2 animation playback", () => {
  for (const mode of ["loop", "once"] as const) {
    it(`writes exactly the values Babylon evaluate gives, forwards and backwards, in ${mode} mode`, () => withGroup(mode, (group) => {
      const channels = sparseNativeChannels(), targets = channels.map(() => ({ position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity(), influence: 0, scaling: Vector3.One() }));
      channels.forEach((animation, index) => group.addTargetedAnimation(animation, targets[index]));
      const durationSeconds = 1.5, playback = createNativeClipPlayback(group, durationSeconds, mode);
      for (const timeSeconds of sampleTimes) {
        playback.seek(timeSeconds);
        channels.forEach((animation, index) => {
          const expected = (mode === "loop" ? evaluatedLoopValue : evaluatedOnceValue)(animation, mode === "loop" ? timeSeconds : Math.min(timeSeconds, durationSeconds), durationSeconds);
          expect(comparable((targets[index] as Record<string, unknown>)[animation.targetProperty])).toEqual(comparable(expected));
        });
      }
    }));
  }

  it("writes into one owned transform value per channel and never into the clip keys", () => withGroup("owned", (group) => {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, 2);
    const owned = target.position;
    expect(animation.getKeys().some(key => key.value === owned)).toBe(false);
    playback.play();
    for (let step = 0; step < 50; step++) { playback.advance(.07); expect(target.position).toBe(owned); }
    target.position.x = 99;
    expect(animation.getKeys().map(key => key.value.x)).toEqual([0, 6]);
  }));

  it("interpolates the last sparse key back to key zero over the source duration, with quaternion slerp", () => withGroup("wrap", (group) => {
    const position = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    position.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const rotation = new Animation("Rotation", "rotationQuaternion", 60, Animation.ANIMATIONTYPE_QUATERNION);
    const first = Quaternion.Identity(), last = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    rotation.setKeys([{ frame: 0, value: first }, { frame: 90, value: last }]);
    const target = { position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity() };
    group.addTargetedAnimation(position, target); group.addTargetedAnimation(rotation, target);
    const playback = createNativeClipPlayback(group, 2);
    playback.seek(1); expect(target.position.x).toBeCloseTo(4);
    playback.seek(1.75); expect(target.position.x).toBeCloseTo(3);
    expect(target.rotationQuaternion.asArray()).toEqual(Quaternion.Slerp(last, first, .5).asArray());
    playback.seek(2); expect(target.position.x).toBe(0);
  }));

  it("pauses and resumes a source-duration clock independently from Babylon's last-key clamp", () => withGroup("clock", (group) => {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, 2); playback.play(); playback.advance(1.75);
    expect(target.position.x).toBeCloseTo(3); expect(playback.loopCount).toBe(0);
    playback.pause(); playback.advance(10); expect(playback.timeSeconds).toBe(1.75);
    playback.play(); playback.advance(.25); expect(playback.timeSeconds).toBe(0); expect(playback.loopCount).toBe(1); expect(target.position.x).toBe(0);
    expect(group.targetedAnimations[0]!.animation.getKeys()).toHaveLength(2);
  }));

  it("plays death once, holds its final pose after a stall and restarts only explicitly", () => withGroup("death", (group) => {
    const animation = new Animation("Death", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 1, 0) }, { frame: 90, value: new Vector3(0, .1, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const duration = 91 / 30, playback = createNativeClipPlayback(group, duration, "once");
    playback.seek(90.5 / 30); expect(target.position.y).toBe(.1); playback.seek(0);
    playback.play(); playback.advance(10);
    expect(playback.timeSeconds).toBe(duration); expect(playback.elapsedSeconds).toBe(duration);
    expect(playback.loopCount).toBe(0); expect(playback.completed).toBe(true); expect(playback.playing).toBe(false);
    expect(target.position.y).toBe(.1);
    playback.play(); playback.advance(1); expect(target.position.y).toBe(.1);
    playback.restart(); expect(playback.completed).toBe(false); expect(playback.playing).toBe(true); expect(target.position.y).toBe(1);
    playback.advance(1.5); expect(target.position.y).toBeCloseTo(.55);
    playback.pause(); playback.seek(3); expect(target.position.y).toBe(.1); expect(playback.playing).toBe(false);
    target.position.y = 99;
    expect(animation.getKeys().at(-1)!.value.y).toBe(.1);
    expect(() => playback.seek(Number.NaN)).toThrow(); expect(() => playback.advance(-1)).toThrow();
  }));

  function lastKeyClipAdvancedInQuarterSeconds(group: AnimationGroup, mode: "loop" | "once") {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, 2, mode), steps: { previous: number; elapsed: number; timeSeconds: number; x: number }[] = [];
    playback.play();
    for (let step = 0; step < 16; step++) {
      const previous = playback.elapsedSeconds;
      playback.advance(.25);
      steps.push({ previous, elapsed: playback.elapsedSeconds, timeSeconds: playback.timeSeconds, x: target.position.x });
    }
    return steps;
  }

  it("crosses loop events at the wrap, the clip end and the last key in source order on the playback clock", () => withGroup("loop", (group) => {
    const events: NativeSoundEvent[] = [["start", 0], ["last-key", 1.5], ["clip-end", 2]].map(([sound, timeSeconds]) =>
      ({ clip: "fixture", timeSeconds: timeSeconds as number, sound: sound as string, resolvedFile: `${sound}.wav` }));
    const steps = lastKeyClipAdvancedInQuarterSeconds(group, "loop");
    const crossings = steps.flatMap(({ previous, elapsed }, index) => nativeSoundEventsBetween(events, "fixture", previous, elapsed, 2, index === 0)
      .map(occurrence => [occurrence.event.sound, occurrence.elapsedSeconds]));
    expect(crossings).toEqual([["start", 0], ["last-key", 1.5], ["start", 2], ["clip-end", 2], ["last-key", 3.5], ["start", 4], ["clip-end", 4]]);
    expect(steps.filter(step => step.timeSeconds === 1.5).map(step => step.x)).toEqual([6, 6]);
    expect(steps.at(-1)).toEqual({ previous: 3.75, elapsed: 4, timeSeconds: 0, x: 0 });
  }));

  it("stops a one-shot clock at the source duration and holds the last key pose from the last key time on", () => withGroup("once", (group) => {
    const steps = lastKeyClipAdvancedInQuarterSeconds(group, "once");
    expect(steps.map(step => step.elapsed)).toEqual([.25, .5, .75, 1, 1.25, 1.5, 1.75, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect(steps.slice(5).map(step => step.x)).toEqual(Array(11).fill(6));
  }));

  it("refuses step, tangent and mixed-type keys instead of sampling them differently from glTF LINEAR", () => {
    const step = new Animation("Step", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    step.setKeys([{ frame: 0, value: Vector3.Zero(), interpolation: AnimationKeyInterpolation.STEP }, { frame: 10, value: Vector3.One() }]);
    const tangent = new Animation("Tangent", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    tangent.setKeys([{ frame: 0, value: Vector3.Zero(), outTangent: Vector3.One() }, { frame: 10, value: Vector3.One(), inTangent: Vector3.One() }]);
    const mixed = new Animation("Mixed", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    mixed.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 10, value: Quaternion.Identity() }]);
    for (const animation of [step, tangent, mixed]) {
      withGroup(animation.name, (group) => {
        group.addTargetedAnimation(animation, { position: Vector3.Zero() });
        expect(() => createNativeClipPlayback(group, 1)).toThrow(/Unsupported native animation/);
      });
    }
  });
});
