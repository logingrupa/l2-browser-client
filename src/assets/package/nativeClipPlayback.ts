import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Animation } from "@babylonjs/core/Animations/animation";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { AnimationKeyInterpolation, type IAnimationKey } from "@babylonjs/core/Animations/animationKey";
import { blendNativeRotationToRef, nativeWrapRotationTarget } from "./nativeRotationBlend";

export interface NativeClipTiming {
  readonly durationSeconds: number;
  readonly frameCount: number;
}

export interface NativeClipPlayback {
  readonly durationSeconds: number;
  readonly timeSeconds: number;
  readonly loopCount: number;
  readonly elapsedSeconds: number;
  readonly notifyElapsedSeconds: number;
  readonly looping: boolean;
  readonly completed: boolean;
  readonly playing: boolean;
  play(): void;
  restart(): void;
  pause(): void;
  seek(timeSeconds: number): void;
  advanceTween(deltaSeconds: number): number;
  advance(deltaSeconds: number): void;
}

type NativeKeyValue = Vector3 | Quaternion | number;

interface NativeChannelWriter {
  readonly framesPerSecond: number;
  readonly keys: readonly IAnimationKey[];
  readonly owner: Record<string, unknown>;
  readonly property: string;
  readonly drawnValue: NativeKeyValue | null;
  readonly wrapTarget: NativeKeyValue;
  keyCursor: number;
}

export function validateNativeClipTiming(group: AnimationGroup, timing: NativeClipTiming): void {
  const durationSeconds = timing.durationSeconds;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("Invalid native clip duration.");
  if (!Number.isInteger(timing.frameCount) || timing.frameCount < 1) throw new Error("Invalid native clip frame count.");
  if (!group.targetedAnimations.length) throw new Error("The native clip has no animated channels.");
  for (const { animation } of group.targetedAnimations) {
    const last = animation.getKeys().at(-1);
    if (!last || last.frame / animation.framePerSecond > durationSeconds + 1e-5) throw new Error(`Native duration ends before a key in ${group.name}.`);
  }
}

function keyValueKind(value: unknown): "vector" | "quaternion" | "number" | undefined {
  if (value instanceof Quaternion) return "quaternion";
  if (value instanceof Vector3) return "vector";
  return typeof value === "number" ? "number" : undefined;
}

function requireLinearNativeKeys(animation: Animation): readonly IAnimationKey[] {
  const keys = animation.getKeys(), kind = keyValueKind(keys[0]?.value);
  if (kind === undefined || animation.getEasingFunction()) throw new Error(`Unsupported native animation channel: ${animation.targetProperty}`);
  for (const key of keys) {
    if (keyValueKind(key.value) !== kind || key.interpolation === AnimationKeyInterpolation.STEP || key.inTangent !== undefined
      || key.outTangent !== undefined || key.easingFunction) throw new Error(`Unsupported native animation key in ${animation.targetProperty}.`);
  }
  return keys;
}

function cloneKeyValue(value: NativeKeyValue): NativeKeyValue {
  return typeof value === "number" ? value : value.clone();
}

function drawnValueToTweenFrom(current: unknown, firstValue: NativeKeyValue, tweensFromDrawnPose: boolean): NativeKeyValue | null {
  if (!tweensFromDrawnPose || keyValueKind(current) !== keyValueKind(firstValue)) return null;
  return cloneKeyValue(current as NativeKeyValue);
}

function createNativeChannelWriter(animation: Animation, target: unknown, tweensFromDrawnPose: boolean): NativeChannelWriter {
  const path = animation.targetPropertyPath;
  let owner = target as Record<string, unknown>;
  for (const segment of path.slice(0, -1)) {
    const child = owner[segment];
    if (typeof child !== "object" || child === null) throw new Error(`Unsupported animation target: ${animation.targetProperty}`);
    owner = child as Record<string, unknown>;
  }
  const property = path.at(-1);
  if (!property) throw new Error("The native animation has an empty target property.");
  const keys = requireLinearNativeKeys(animation), firstValue = keys[0]!.value as NativeKeyValue;
  const lastValue = keys.at(-1)!.value as NativeKeyValue;
  const drawnValue = drawnValueToTweenFrom(owner[property], firstValue, tweensFromDrawnPose);
  const wrapTarget = firstValue instanceof Quaternion ? nativeWrapRotationTarget(lastValue as Quaternion, firstValue) : firstValue;
  owner[property] = cloneKeyValue(firstValue);
  return { framesPerSecond: animation.framePerSecond, keys, owner, property, drawnValue, wrapTarget, keyCursor: 0 };
}

function writeKeyValue(writer: NativeChannelWriter, value: NativeKeyValue): void {
  if (typeof value === "number") writer.owner[writer.property] = value;
  else (writer.owner[writer.property] as Vector3 & Quaternion).copyFrom(value as Vector3 & Quaternion);
}

function writeKeyBlend(writer: NativeChannelWriter, from: NativeKeyValue, to: NativeKeyValue, amount: number): void {
  if (amount === 0) return writeKeyValue(writer, from);
  const current = writer.owner[writer.property];
  if (from instanceof Quaternion) blendNativeRotationToRef(from, to as Quaternion, amount, current as Quaternion);
  else if (from instanceof Vector3) Vector3.LerpToRef(from, to as Vector3, amount, current as Vector3);
  else writer.owner[writer.property] = from + ((to as number) - from) * amount;
}

function writeTweenFrame(writer: NativeChannelWriter, weight: number): void {
  const firstValue = writer.keys[0]!.value as NativeKeyValue, drawnValue = writer.drawnValue;
  if (drawnValue === null) return writeKeyValue(writer, firstValue);
  const current = writer.owner[writer.property];
  if (drawnValue instanceof Quaternion) Quaternion.SlerpToRef(drawnValue, firstValue as Quaternion, weight, current as Quaternion).normalize();
  else if (drawnValue instanceof Vector3) Vector3.LerpToRef(drawnValue, firstValue as Vector3, weight, current as Vector3);
  else writer.owner[writer.property] = drawnValue + ((firstValue as number) - drawnValue) * weight;
}

function writeFrameBetweenKeys(writer: NativeChannelWriter, frame: number): void {
  const keys = writer.keys, lastIndex = keys.length - 1;
  let key = writer.keyCursor;
  while (key > 0 && frame < keys[key]!.frame) --key;
  while (key + 1 < lastIndex && frame >= keys[key + 1]!.frame) ++key;
  writer.keyCursor = key;
  const start = keys[key]!, end = keys[key + 1]!;
  writeKeyBlend(writer, start.value as NativeKeyValue, end.value as NativeKeyValue, (frame - start.frame) / (end.frame - start.frame));
}

function writeTrackFrame(writer: NativeChannelWriter, frame: number, wrapEndFrame: number): void {
  const keys = writer.keys, first = keys[0]!, last = keys.at(-1)!;
  if (keys.length === 1 || frame <= first.frame) return writeKeyValue(writer, first.value as NativeKeyValue);
  if (frame < last.frame) return writeFrameBetweenKeys(writer, frame);
  if (wrapEndFrame <= last.frame) return writeKeyValue(writer, last.value as NativeKeyValue);
  writeKeyBlend(writer, last.value as NativeKeyValue, writer.wrapTarget, (frame - last.frame) / (wrapEndFrame - last.frame));
}

function oneShotEndKeyTimeSeconds(timing: NativeClipTiming): number {
  return Math.fround(timing.durationSeconds * (timing.frameCount - 1) / timing.frameCount);
}

function nativeLastPositionSeconds(timing: NativeClipTiming): number {
  return Math.fround(1 - Math.fround(1 / timing.frameCount)) * timing.durationSeconds;
}

export function createNativeClipPlayback(group: AnimationGroup, timing: NativeClipTiming, mode: "loop" | "once" = "loop", tweenSeconds = 0): NativeClipPlayback {
  validateNativeClipTiming(group, timing);
  const durationSeconds = timing.durationSeconds, endSeconds = mode === "loop" ? durationSeconds : oneShotEndKeyTimeSeconds(timing);
  if (!(Number.isFinite(tweenSeconds) && tweenSeconds >= 0)) throw new Error("Native clip tween must be finite and non-negative.");
  const writers = group.targetedAnimations.map(({ animation, target }) => createNativeChannelWriter(animation, target, tweenSeconds > 0));
  const lastPositionSeconds = nativeLastPositionSeconds(timing);
  let elapsed = 0, oneShotNotifyElapsed = 0, playing = false, tweenRemainingSeconds = tweenSeconds;
  const looping = mode === "loop";
  const completed = () => !looping && tweenRemainingSeconds <= 0 && elapsed >= endSeconds;
  const moveOneShotNotifyWindowTo = (unclampedElapsedSeconds: number) => {
    oneShotNotifyElapsed = completed() ? Math.max(unclampedElapsedSeconds, lastPositionSeconds) : unclampedElapsedSeconds;
  };
  const tweenWeight = () => tweenRemainingSeconds > 0 ? 1 - tweenRemainingSeconds / tweenSeconds : 1;
  const clipTimeSeconds = () => looping ? elapsed % durationSeconds : elapsed;
  const apply = () => {
    if (tweenRemainingSeconds > 0) { const weight = tweenWeight(); for (const writer of writers) writeTweenFrame(writer, weight); return; }
    const timeSeconds = clipTimeSeconds();
    for (const writer of writers) writeTrackFrame(writer, timeSeconds * writer.framesPerSecond, durationSeconds * writer.framesPerSecond);
  };
  const endTween = () => { tweenRemainingSeconds = 0; };
  group.stop(); apply();
  return {
    durationSeconds,
    get timeSeconds() { return clipTimeSeconds(); },
    get loopCount() { return looping ? Math.floor(elapsed / durationSeconds) : 0; },
    get elapsedSeconds() { return elapsed; },
    get notifyElapsedSeconds() { return looping ? elapsed : oneShotNotifyElapsed; },
    get looping() { return looping; },
    get completed() { return completed(); },
    get playing() { return playing; },
    play: () => { if (!completed()) playing = true; },
    restart: () => { elapsed = 0; playing = true; endTween(); moveOneShotNotifyWindowTo(elapsed); apply(); },
    pause: () => { playing = false; },
    seek(timeSeconds) {
      if (!Number.isFinite(timeSeconds) || timeSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
      elapsed = looping ? timeSeconds : Math.min(timeSeconds, endSeconds);
      endTween();
      moveOneShotNotifyWindowTo(elapsed);
      if (completed()) playing = false;
      apply();
    },
    advanceTween(deltaSeconds) {
      if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
      if (!playing || tweenRemainingSeconds <= 0) return deltaSeconds;
      const spentSeconds = Math.min(tweenRemainingSeconds, deltaSeconds);
      tweenRemainingSeconds -= spentSeconds;
      apply();
      return deltaSeconds - spentSeconds;
    },
    advance(deltaSeconds) {
      if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
      if (!playing) return;
      const unclampedElapsedSeconds = elapsed + deltaSeconds;
      elapsed = looping ? unclampedElapsedSeconds : Math.min(unclampedElapsedSeconds, endSeconds);
      moveOneShotNotifyWindowTo(unclampedElapsedSeconds);
      if (completed()) playing = false;
      apply();
    },
  };
}
