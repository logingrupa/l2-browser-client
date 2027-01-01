import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { AnimationKeyInterpolation } from "@babylonjs/core/Animations/animationKey";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { tweenZeroStartPosition, type NativeClipTiming } from "../../src/assets/package/nativeClipStart";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

function withGroup(name: string, body: (group: AnimationGroup) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(name, scene);
  try { body(group); } finally { scene.dispose(); engine.dispose(); }
}

const rw17Q4HeldDotThreshold = 0.9999998807907104, rw17Q4LinearDotThreshold = 0.550000011920929, rw17Q4NormalizeMinimum = 9.999999747378752e-6;

function blendOracleOfRw17Q4Pseudocode(from: Quaternion, to: Quaternion, amount: number): Quaternion {
  const float32 = Math.fround, alpha = float32(amount);
  const nativeFrom = [from.x, from.z, from.y, from.w], nativeTo = [to.x, to.z, to.y, to.w];
  const dot = float32(((nativeFrom[0]! * nativeTo[0]! + nativeFrom[1]! * nativeTo[1]!) + nativeFrom[2]! * nativeTo[2]!) + nativeFrom[3]! * nativeTo[3]!);
  if (dot > rw17Q4HeldDotThreshold) return from.clone();
  const angle = float32(Math.acos(dot)), inverseSine = float32(1 / Math.sin(angle));
  const [fromWeight, toWeight] = dot > rw17Q4LinearDotThreshold ? [float32(1 - alpha), alpha]
    : [float32(Math.sin((1 - alpha) * angle) * inverseSine), float32(Math.sin(alpha * angle) * inverseSine)];
  let blended = nativeFrom.map((component, index) => float32(fromWeight * component + toWeight * nativeTo[index]!));
  const lengthSquared = float32(((blended[0]! ** 2 + blended[1]! ** 2) + blended[2]! ** 2) + blended[3]! ** 2);
  if (lengthSquared >= rw17Q4NormalizeMinimum) {
    const inverseLength = float32(1 / float32(Math.sqrt(lengthSquared)));
    blended = blended.map(component => float32(inverseLength * component));
  }
  return new Quaternion(blended[0], blended[2], blended[1], blended[3]);
}

function wrapTargetOracleOfRw14Pseudocode(last: Quaternion, first: Quaternion): Quaternion {
  const squaredLength = (quaternion: Quaternion) => quaternion.x ** 2 + quaternion.y ** 2 + quaternion.z ** 2 + quaternion.w ** 2;
  return squaredLength(first.add(last)) < squaredLength(first.subtract(last)) ? first.scale(-1) : first;
}

function blendedKeyValue(from: unknown, to: unknown, amount: number): unknown {
  if (amount === 0) return from;
  if (from instanceof Quaternion) return blendOracleOfRw17Q4Pseudocode(from, to as Quaternion, amount);
  if (from instanceof Vector3) return Vector3.Lerp(from, to as Vector3, amount);
  return (from as number) + ((to as number) - (from as number)) * amount;
}

function nativeTrackValue(animation: Animation, timeSeconds: number, durationSeconds: number): unknown {
  const keys = animation.getKeys(), first = keys[0]!, last = keys.at(-1)!, frame = timeSeconds * animation.framePerSecond;
  if (keys.length === 1 || frame <= first.frame) return first.value;
  if (frame < last.frame) {
    const index = keys.findIndex(key => key.frame > frame) - 1, start = keys[index]!, end = keys[index + 1]!;
    return blendedKeyValue(start.value, end.value, (frame - start.frame) / (end.frame - start.frame));
  }
  const wrapEnd = durationSeconds * animation.framePerSecond;
  if (wrapEnd <= last.frame) return last.value;
  const wrapTarget = last.value instanceof Quaternion ? wrapTargetOracleOfRw14Pseudocode(last.value, first.value as Quaternion) : first.value;
  return blendedKeyValue(last.value, wrapTarget, (frame - last.frame) / (wrapEnd - last.frame));
}

function evaluatedLoopValue(animation: Animation, timeSeconds: number, timing: NativeClipTiming): unknown {
  const durationSeconds = timing.durationSeconds;
  return nativeTrackValue(animation, timeSeconds % durationSeconds, durationSeconds);
}

function evaluatedOnceValue(animation: Animation, timeSeconds: number, timing: NativeClipTiming): unknown {
  const endSeconds = Math.fround(timing.durationSeconds * (timing.frameCount - 1) / timing.frameCount);
  return nativeTrackValue(animation, Math.max(0, Math.min(timeSeconds, endSeconds)), timing.durationSeconds);
}

function components(value: unknown): number[] {
  return value instanceof Vector3 || value instanceof Quaternion ? value.asArray() : [value as number];
}

const samplerDigits = 12;

function expectSameComponents(actual: unknown, expected: unknown): void {
  const actualComponents = components(actual), expectedComponents = components(expected);
  expect(actualComponents).toHaveLength(expectedComponents.length);
  actualComponents.forEach((component, index) => expect(component).toBeCloseTo(expectedComponents[index]!, samplerDigits));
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

const twoSecondClipTiming = { durationSeconds: 2, frameCount: 4 };
const sampleTimes = [0, .01, .2333, .2667, .7, 1.4666, 1.47, 1.49, 1.5, 3.2, .1, 2.9, 1.0001, 0, 4.4, .05];

describe("native UE2 animation playback", () => {
  for (const mode of ["loop", "once"] as const) {
    it(`writes the native sampler values of each key pair, forwards and backwards, in ${mode} mode`, () => withGroup(mode, (group) => {
      const channels = sparseNativeChannels(), targets = channels.map(() => ({ position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity(), influence: 0, scaling: Vector3.One() }));
      channels.forEach((animation, index) => group.addTargetedAnimation(animation, targets[index]));
      const timing = { durationSeconds: 1.5, frameCount: 45 }, playback = createNativeClipPlayback(group, timing, mode);
      for (const timeSeconds of sampleTimes) {
        playback.seek(timeSeconds);
        channels.forEach((animation, index) => {
          const expected = (mode === "loop" ? evaluatedLoopValue : evaluatedOnceValue)(animation, timeSeconds, timing);
          expectSameComponents((targets[index] as Record<string, unknown>)[animation.targetProperty], expected);
        });
      }
    }));
  }

  it("writes into one owned transform value per channel and never into the clip keys", () => withGroup("owned", (group) => {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, twoSecondClipTiming);
    const owned = target.position;
    expect(animation.getKeys().some(key => key.value === owned)).toBe(false);
    playback.play();
    for (let step = 0; step < 50; step++) { playback.advance(.07); expect(target.position).toBe(owned); }
    target.position.x = 99;
    expect(animation.getKeys().map(key => key.value.x)).toEqual([0, 6]);
  }));

  it("blends the last sparse key back to key zero over the source duration with the native rotation blend", () => withGroup("wrap", (group) => {
    const position = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    position.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const rotation = new Animation("Rotation", "rotationQuaternion", 60, Animation.ANIMATIONTYPE_QUATERNION);
    const first = Quaternion.Identity(), last = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    rotation.setKeys([{ frame: 0, value: first }, { frame: 90, value: last }]);
    const target = { position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity() };
    group.addTargetedAnimation(position, target); group.addTargetedAnimation(rotation, target);
    const playback = createNativeClipPlayback(group, twoSecondClipTiming);
    playback.seek(1); expect(target.position.x).toBeCloseTo(4);
    playback.seek(1.75); expect(target.position.x).toBeCloseTo(3);
    expect(target.rotationQuaternion.asArray()).toEqual(blendOracleOfRw17Q4Pseudocode(last, wrapTargetOracleOfRw14Pseudocode(last, first), .5).asArray());
    playback.seek(2); expect(target.position.x).toBe(0);
  }));

  it("pauses and resumes a source-duration clock independently from Babylon's last-key clamp", () => withGroup("clock", (group) => {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, twoSecondClipTiming);
    expect(playback.timeSeconds).toBe(tweenZeroStartPosition("loop") * twoSecondClipTiming.durationSeconds);
    playback.seek(0); playback.play(); playback.advance(1.75);
    expect(target.position.x).toBeCloseTo(3); expect(playback.loopCount).toBe(0);
    playback.pause(); playback.advance(10); expect(playback.timeSeconds).toBe(1.75);
    playback.play(); playback.advance(.25); expect(playback.timeSeconds).toBe(0); expect(playback.loopCount).toBe(1); expect(target.position.x).toBe(0);
    expect(group.targetedAnimations[0]!.animation.getKeys()).toHaveLength(2);
  }));

  it("plays death once to its last key at 1 - 1/numFrames, holds that pose after a stall and restarts only explicitly", () => withGroup("death", (group) => {
    const animation = new Animation("Death", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 1, 0) }, { frame: 90, value: new Vector3(0, .1, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const timing = { durationSeconds: 91 / 30, frameCount: 91 }, lastPositionSeconds = Math.fround(1 - 1 / 91) * timing.durationSeconds;
    const playback = createNativeClipPlayback(group, timing, "once");
    playback.seek(90.5 / 30); expect(target.position.y).toBe(.1); playback.seek(0);
    playback.play(); playback.advance(10);
    expect(playback.timeSeconds).toBe(lastPositionSeconds); expect(playback.elapsedSeconds).toBe(lastPositionSeconds);
    expect(playback.loopCount).toBe(0); expect(playback.completed).toBe(true); expect(playback.playing).toBe(false);
    expect(target.position.y).toBe(.1);
    playback.play(); playback.advance(1); expect(target.position.y).toBe(.1);
    playback.seek(0); playback.play(); expect(playback.completed).toBe(false); expect(playback.playing).toBe(true); expect(target.position.y).toBe(1);
    playback.advance(1.5); expect(target.position.y).toBeCloseTo(.55);
    playback.pause(); playback.seek(3); expect(target.position.y).toBe(.1); expect(playback.playing).toBe(false);
    target.position.y = 99;
    expect(animation.getKeys().at(-1)!.value.y).toBe(.1);
    expect(() => playback.seek(Number.NaN)).toThrow(); expect(() => playback.advance(-1)).toThrow();
  }));

  function lastKeyClipAdvancedInQuarterSeconds(group: AnimationGroup, mode: "loop" | "once", notifyNormalizedTimes: readonly number[] = []) {
    const animation = new Animation("Position", "position", 60, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: new Vector3(0, 0, 0) }, { frame: 90, value: new Vector3(6, 0, 0) }]);
    const target = { position: Vector3.Zero() }; group.addTargetedAnimation(animation, target);
    const playback = createNativeClipPlayback(group, twoSecondClipTiming, mode, 0, otherNotifiesAt(notifyNormalizedTimes));
    const steps: { previous: number; elapsed: number; timeSeconds: number; x: number; fired: readonly { eventOrdinal: number; elapsedSeconds: number }[] }[] = [];
    playback.play();
    for (let step = 0; step < 16; step++) {
      const previous = playback.elapsedSeconds;
      playback.advance(.25);
      const fired = playback.firedNotifiesOfLastAdvance.map(firedNotify =>
        ({ eventOrdinal: firedNotify.eventOrdinal, elapsedSeconds: (firedNotify.completedLoops + firedNotify.normalizedTime) * twoSecondClipTiming.durationSeconds }));
      steps.push({ previous, elapsed: playback.elapsedSeconds, timeSeconds: playback.timeSeconds, x: target.position.x, fired });
    }
    return steps;
  }

  it("fires loop notifies at the last key and the clip end on each pass but never one at exactly 0, and a clip-end notify ends its update at 0 (RW-19 q3 add02dc0)", () => withGroup("loop", (group) => {
    const notifySounds = ["start", "last-key", "clip-end"];
    const steps = lastKeyClipAdvancedInQuarterSeconds(group, "loop", [0, .75, 1]);
    const crossings = steps.flatMap(step => step.fired.map(fired => [notifySounds[fired.eventOrdinal], fired.elapsedSeconds]));
    expect(crossings).toEqual([["last-key", 1.5], ["clip-end", 2], ["last-key", 3.5], ["clip-end", 4]]);
    expect(steps.filter(step => step.timeSeconds === 1.5).map(step => step.x)).toEqual([6, 6]);
    expect(steps.at(-1)).toEqual({ previous: 3.75, elapsed: 4, timeSeconds: 0, x: 0, fired: [{ eventOrdinal: 2, elapsedSeconds: 4 }] });
  }));

  it("starts a tween 0 one-shot at F(0.001), steps its float32 position and stops at its last key, position 1 - 1/numFrames, holding that pose (RW-17b q3, q5)", () => withGroup("once", (group) => {
    const steps = lastKeyClipAdvancedInQuarterSeconds(group, "once");
    const channelStep = Math.fround(1 / twoSecondClipTiming.durationSeconds) * Math.fround(.25);
    let position = Math.fround(.001);
    const positionsBeforeTheEnd = Array.from({ length: 5 }, () => (position = Math.fround(position + channelStep)) * twoSecondClipTiming.durationSeconds);
    expect(steps.map(step => step.elapsed)).toEqual([...positionsBeforeTheEnd, ...Array(11).fill(Math.fround(1 - 1 / 4) * twoSecondClipTiming.durationSeconds)]);
    expect(steps.slice(5).map(step => step.x)).toEqual(Array(11).fill(6));
  }));

  it("stops a 31-frame one-shot at the client's last position F(1 - 1/31) 0.9677419066429138, which F(1 - F(1/31)) misses (RW-17b notifies-near-the-end.json a7cc2c8c, Rebirth_FFighter)", () => withGroup("rebirth", (group) => {
    const clientLastPosition = 0.9677419066429138, timing = { durationSeconds: 31 / 15, frameCount: 31 };
    expect(Math.fround(1 - Math.fround(1 / 31))).not.toBe(clientLastPosition);
    const animation = new Animation("Position", "position", 15, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: 30, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    const playback = createNativeClipPlayback(group, timing, "once");
    playback.play(); playback.advance(10);
    expect(playback.completed).toBe(true);
    expect(Math.fround(playback.timeSeconds / timing.durationSeconds)).toBe(clientLastPosition);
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
        expect(() => createNativeClipPlayback(group, { durationSeconds: 1, frameCount: 30 })).toThrow(/Unsupported native animation/);
      });
    }
  });
});
