import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { nativeClipStartOf, nativeClipStartSource, tweenZeroStartPosition } from "../../src/assets/package/nativeClipStart";

const drawBlendSource = "rea-deliveries/20261230-cast-timing-rw7 draw-blend.jsonl sha256 99f2a514e20d2122dd0195144827903d7621747b5dc4d46b9df06d9f9a32b19d";
const typeOneSliceTweenSeconds = 0.20000000298023224;
const typeOneSliceDraws = [
  { ms: 3, activeTime51c: 0.0036474999506026506, tweenWeight60: 0 },
  { ms: 8, activeTime51c: 0.01152849942445755, tweenWeight60: 0.039405014365911484 },
  { ms: 12, activeTime51c: 0.015043199062347412, tweenWeight60: 0.056978486478328705 },
  { ms: 22, activeTime51c: 0.026020098477602005, tweenWeight60: 0.111862912774086 },
  { ms: 48, activeTime51c: 0.05147769674658775, tweenWeight60: 0.2391507774591446 },
];
const typeOneSliceClipTiming = { durationSeconds: 47 / 30, frameCount: 47 };
const exactDigits = 12;
const measuredWeightDigits = 6;

function expectComponentsClose(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((component, index) => expect(component).toBeCloseTo(expected[index]!, exactDigits));
}

interface BoneTarget { position: Vector3; rotationQuaternion: Quaternion }

function withClip(body: (group: AnimationGroup, bone: BoneTarget, frameZero: { position: Vector3; rotation: Quaternion }) => void): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup("SpAtk01_1HS_MFighter", scene);
  const frameZero = { position: new Vector3(1, 2, 3), rotation: Quaternion.RotationAxis(Vector3.Up(), 1.2) };
  const bone: BoneTarget = { position: new Vector3(-1, 0, .5), rotationQuaternion: Quaternion.RotationAxis(new Vector3(1, 0, 0), -.4) };
  const position = new Animation("position", "position", 30, Animation.ANIMATIONTYPE_VECTOR3);
  position.setKeys([{ frame: 0, value: frameZero.position }, { frame: 46, value: new Vector3(4, 4, 4) }]);
  const rotation = new Animation("rotation", "rotationQuaternion", 30, Animation.ANIMATIONTYPE_QUATERNION);
  rotation.setKeys([{ frame: 0, value: frameZero.rotation }, { frame: 46, value: Quaternion.Identity() }]);
  group.addTargetedAnimation(position, bone);
  group.addTargetedAnimation(rotation, bone);
  try { body(group, bone, frameZero); } finally { scene.dispose(); engine.dispose(); }
}

describe(`native clip tween from the last drawn pose (q5, ${drawBlendSource}; ${nativeClipStartSource})`, () => {
  it("starts a tweened clip at -1/N and tweens at F(1 / (N * tween)), and a one-frame clip at -1 with 1 / tween or F(10) at tween 0", () => {
    expect(nativeClipStartOf("once", 47, typeOneSliceTweenSeconds)).toEqual({ position: Math.fround(-1 / 47), tweenRate: Math.fround(1 / (47 * Math.fround(typeOneSliceTweenSeconds))) });
    expect(nativeClipStartOf("loop", 1, typeOneSliceTweenSeconds)).toEqual({ position: -1, tweenRate: Math.fround(1 / Math.fround(typeOneSliceTweenSeconds)) });
    expect(nativeClipStartOf("once", 1, 0)).toEqual({ position: -1, tweenRate: Math.fround(10) });
    expect(nativeClipStartOf("loop", 47, 0)).toEqual({ position: tweenZeroStartPosition("loop"), tweenRate: 0 });
  });

  it("draws the last pose at weight 0, then blends to frame 0 with the linear weight of the type 1, one slice draws, slerp on rotation and lerp on position", () => withClip((group, bone, frameZero) => {
    const drawnPosition = bone.position.clone(), drawnRotation = bone.rotationQuaternion.clone();
    const playback = createNativeClipPlayback(group, typeOneSliceClipTiming, "once", typeOneSliceTweenSeconds);
    playback.play();
    expectComponentsClose(bone.position.asArray(), drawnPosition.asArray());
    expectComponentsClose(bone.rotationQuaternion.asArray(), drawnRotation.asArray());
    let previousActiveTime = typeOneSliceDraws[0]!.activeTime51c;
    for (const draw of typeOneSliceDraws.slice(1)) {
      playback.advance(draw.activeTime51c - previousActiveTime);
      previousActiveTime = draw.activeTime51c;
      const drawnWeight = (bone.position.x - drawnPosition.x) / (frameZero.position.x - drawnPosition.x);
      expect(drawnWeight).toBeCloseTo(draw.tweenWeight60, measuredWeightDigits);
      expectComponentsClose(bone.rotationQuaternion.asArray(), Quaternion.Slerp(drawnRotation, frameZero.rotation, drawnWeight).normalize().asArray());
      expectComponentsClose(bone.position.asArray(), Vector3.Lerp(drawnPosition, frameZero.position, drawnWeight).asArray());
      expect(playback.elapsedSeconds).toBe(0);
    }
  }));

  it("runs the clip from 0 with the time left once the tween reaches 0, in the same update (RW-20 q1)", () => withClip((group, bone, frameZero) => {
    const playback = createNativeClipPlayback(group, typeOneSliceClipTiming, "once", typeOneSliceTweenSeconds);
    playback.play();
    playback.advance(typeOneSliceTweenSeconds);
    expect(playback.timeSeconds).toBeLessThan(1e-6);
    bone.position.asArray().forEach((component, index) => expect(component).toBeCloseTo(frameZero.position.asArray()[index]!, measuredWeightDigits));
    playback.advance(.1);
    expect(playback.elapsedSeconds).toBeCloseTo(.1, measuredWeightDigits);
    expect(playback.completed).toBe(false);
  }));

  it(`cuts without a blend at tween 0, the tween of every later slice, to the loop start position F(0.0001) (q5, q10, ${nativeClipStartSource})`, () => withClip((group, bone, frameZero) => {
    const startPosition = tweenZeroStartPosition("loop"), drawnPoses = [bone.rotationQuaternion.clone(), Quaternion.RotationAxis(new Vector3(0, 0, 1), 2.1)];
    const posesAtTheStart = drawnPoses.map(drawnRotation => {
      bone.rotationQuaternion.copyFrom(drawnRotation); bone.position.set(-7, 3, 9);
      const playback = createNativeClipPlayback(group, typeOneSliceClipTiming, "loop", 0);
      playback.play();
      expect(playback.timeSeconds).toBe(startPosition * typeOneSliceClipTiming.durationSeconds);
      return { position: bone.position.asArray(), rotation: bone.rotationQuaternion.asArray() };
    });
    expect(posesAtTheStart[1]).toEqual(posesAtTheStart[0]);
    expectComponentsClose(posesAtTheStart[0]!.position, Vector3.Lerp(frameZero.position, new Vector3(4, 4, 4), startPosition * 47 / 46).asArray());
  }));

  it.each([["once", typeOneSliceTweenSeconds], ["loop", typeOneSliceTweenSeconds], ["once", 0], ["loop", 0]] as const)("tweens a one-frame %s clip at tween %s into frame 0, where it ends with AnimEnd at clip rate 0 (RW-20 q1)", (mode, tweenSeconds) => withClip((group, bone, frameZero) => {
    const playback = createNativeClipPlayback(group, { durationSeconds: 46 / 30, frameCount: 1 }, mode, tweenSeconds);
    playback.play();
    const tweenRate = nativeClipStartOf(mode, 1, tweenSeconds).tweenRate;
    playback.advance(.5 / tweenRate);
    expect([playback.completed, playback.playing]).toEqual([false, true]);
    playback.advance(.5 / tweenRate + 1e-6);
    expect(bone.position.asArray()).toEqual(frameZero.position.asArray());
    expect([playback.completed, playback.playing, playback.elapsedSeconds]).toEqual([true, false, 0]);
  }));

  it("spends no tween while paused and refuses a negative tween", () => withClip((group, bone) => {
    const drawnPosition = bone.position.clone();
    const playback = createNativeClipPlayback(group, typeOneSliceClipTiming, "once", typeOneSliceTweenSeconds);
    playback.advance(.1);
    expectComponentsClose(bone.position.asArray(), drawnPosition.asArray());
    expect(() => createNativeClipPlayback(group, typeOneSliceClipTiming, "once", -1)).toThrow("tween");
  }));
});
