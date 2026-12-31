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

export const nativeClipNotifyStepSource = "RW-17 q3 35f23d46 (rea-deliveries/20261231-skeletal-layout-rw17, manifest 6566b809), correcting RW-7 q6: "
  + "UpdateAnimation 0x106ba890 runs at most 4 rounds; each adds rate * dt to the position, collects every notify of the clip with "
  + "old < time <= that advanced position (0x106bab70 to 0x106babca), then fires them in list order, each moving the position to its time "
  + "(0x106bacae), so the position ends at the last collected notify in list order and the rest of that update is dropped; a loop wraps at the clip "
  + "end and carries the rest into the next round only when no notify fired; a one-shot at or past its last position 1 - 1/N stops there with "
  + "AnimEnd (0x106bad1f). ActiveTime does not lose the dropped time.";
const updateAnimationRoundLimit = 4;

interface NotifyStep {
  readonly positionSeconds: number;
  readonly notifyWindowSeconds: number;
  readonly crossedNotify: boolean;
}

function notifyStep(oldSeconds: number, advancedSeconds: number, notifyTimesSeconds: readonly number[]): NotifyStep {
  const crossed = notifyTimesSeconds.filter(notifySeconds => oldSeconds < notifySeconds && notifySeconds <= advancedSeconds);
  if (crossed.length === 0) return { positionSeconds: advancedSeconds, notifyWindowSeconds: advancedSeconds, crossedNotify: false };
  return { positionSeconds: crossed.at(-1)!, notifyWindowSeconds: Math.max(...crossed), crossedNotify: true };
}

export function createNativeClipPlayback(group: AnimationGroup, timing: NativeClipTiming, mode: "loop" | "once" = "loop", tweenSeconds = 0,
  notifyTimesSeconds: readonly number[] = []): NativeClipPlayback {
  validateNativeClipTiming(group, timing);
  const durationSeconds = timing.durationSeconds, endSeconds = mode === "loop" ? durationSeconds : oneShotEndKeyTimeSeconds(timing);
  if (!(Number.isFinite(tweenSeconds) && tweenSeconds >= 0)) throw new Error("Native clip tween must be finite and non-negative.");
  if (!notifyTimesSeconds.every(Number.isFinite)) throw new Error("Native clip notify times must be finite.");
  const writers = group.targetedAnimations.map(({ animation, target }) => createNativeChannelWriter(animation, target, tweenSeconds > 0));
  const lastPositionSeconds = nativeLastPositionSeconds(timing);
  let positionSeconds = 0, completedLoops = 0, oneShotNotifyElapsed = 0, playing = false, tweenRemainingSeconds = tweenSeconds;
  const looping = mode === "loop";
  const completed = () => !looping && tweenRemainingSeconds <= 0 && positionSeconds >= endSeconds;
  const elapsedSeconds = () => looping ? completedLoops * durationSeconds + positionSeconds : positionSeconds;
  const moveOneShotNotifyWindowTo = (notifiedPositionSeconds: number) => {
    oneShotNotifyElapsed = completed() ? Math.max(notifiedPositionSeconds, lastPositionSeconds) : notifiedPositionSeconds;
  };
  const tweenWeight = () => tweenRemainingSeconds > 0 ? 1 - tweenRemainingSeconds / tweenSeconds : 1;
  const apply = () => {
    if (tweenRemainingSeconds > 0) { const weight = tweenWeight(); for (const writer of writers) writeTweenFrame(writer, weight); return; }
    for (const writer of writers) writeTrackFrame(writer, positionSeconds * writer.framesPerSecond, durationSeconds * writer.framesPerSecond);
  };
  const endTween = () => { tweenRemainingSeconds = 0; };
  const advanceLoopRounds = (deltaSeconds: number) => {
    let remainingSeconds = deltaSeconds;
    for (let round = 0; round < updateAnimationRoundLimit; round += 1) {
      const advancedSeconds = positionSeconds + remainingSeconds, step = notifyStep(positionSeconds, advancedSeconds, notifyTimesSeconds);
      positionSeconds = step.positionSeconds;
      if (positionSeconds < durationSeconds) return;
      completedLoops += 1;
      if (step.crossedNotify) { positionSeconds -= durationSeconds; return; }
      remainingSeconds = positionSeconds - durationSeconds; positionSeconds = 0;
    }
  };
  const advanceOneShot = (deltaSeconds: number) => {
    const step = notifyStep(positionSeconds, positionSeconds + deltaSeconds, notifyTimesSeconds);
    positionSeconds = Math.min(step.positionSeconds, endSeconds);
    moveOneShotNotifyWindowTo(step.notifyWindowSeconds);
  };
  group.stop(); apply();
  return {
    durationSeconds,
    get timeSeconds() { return positionSeconds; },
    get loopCount() { return looping ? completedLoops : 0; },
    get elapsedSeconds() { return elapsedSeconds(); },
    get notifyElapsedSeconds() { return looping ? elapsedSeconds() : oneShotNotifyElapsed; },
    get looping() { return looping; },
    get completed() { return completed(); },
    get playing() { return playing; },
    play: () => { if (!completed()) playing = true; },
    restart: () => { positionSeconds = 0; completedLoops = 0; playing = true; endTween(); moveOneShotNotifyWindowTo(positionSeconds); apply(); },
    pause: () => { playing = false; },
    seek(timeSeconds) {
      if (!Number.isFinite(timeSeconds) || timeSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
      positionSeconds = looping ? timeSeconds % durationSeconds : Math.min(timeSeconds, endSeconds);
      completedLoops = looping ? Math.round((timeSeconds - positionSeconds) / durationSeconds) : 0;
      endTween();
      moveOneShotNotifyWindowTo(positionSeconds);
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
      if (looping) advanceLoopRounds(deltaSeconds); else advanceOneShot(deltaSeconds);
      if (completed()) playing = false;
      apply();
    },
  };
}
