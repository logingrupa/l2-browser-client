import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Animation } from "@babylonjs/core/Animations/animation";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { AnimationKeyInterpolation, type IAnimationKey } from "@babylonjs/core/Animations/animationKey";
import { blendNativeRotationToRef, nativeWrapRotationTarget } from "./nativeRotationBlend";
import {
  runUpdateAnimationRounds, updateAnimationRoundLimit, type FiredClipNotify, type NativeClipNotify, type UpdateAnimationClip, type UpdateAnimationLeftover,
} from "./nativeUpdateAnimationRounds";

export interface NativeClipTiming {
  readonly durationSeconds: number;
  readonly frameCount: number;
}

export interface NativeClipPlayback {
  readonly durationSeconds: number;
  readonly timeSeconds: number;
  readonly loopCount: number;
  readonly elapsedSeconds: number;
  readonly firedNotifiesOfLastAdvance: readonly FiredClipNotify[];
  readonly animEndLeftoverOfLastAdvance: UpdateAnimationLeftover | null;
  readonly looping: boolean;
  readonly completed: boolean;
  readonly playing: boolean;
  play(): void;
  pause(): void;
  seek(timeSeconds: number): void;
  advance(deltaSeconds: number, playRate?: number, roundBudget?: number): void;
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

export function nativeLastPosition(timing: Pick<NativeClipTiming, "frameCount">): number {
  return Math.fround(1 - 1 / timing.frameCount);
}

export function nativeChannelRate(playRate: number, durationSeconds: number): number {
  return Math.fround(Math.fround(playRate) / durationSeconds);
}

export const nativeClipStartSource = "PlayAnim 0x106b2fa0 (rea-deliveries/20261231-notify-edges-rw19 q2.json be68de4e; RW-20 "
  + "rea-deliveries/20261231-clip-start-leftover-rw20 q1.json 593131be): the channel rate F(fps / numFrames * rate) and the last position "
  + "F(1 - 1/numFrames) are stored as float32 from the float rate argument; a clip with a tween starts at -1/N and tweens at F(1 / (N * tween)) "
  + "(0x106b3481 to 0x106b34a5); with tween 0 a loop starts at the float32 0.0001 at 0x108c50a4 (stored at 0x106b35c4) and a one-shot at the "
  + "float32 0.001 at 0x108d7100 (stored at 0x106b3311); a one-frame clip gets rate 0, no notifies, last position 0, position -1 and the tween rate "
  + "1 / tween, or the float32 10 at 0x1089f9dc for tween 0 (0x106b3430 to 0x106b3465), so it ends with AnimEnd at 0; a loop PlayAnim of the clip "
  + "already looping and animating only sets the rate and keeps the position (0x106b3369 to 0x106b33bd).";
const tweenZeroLoopStartPosition = Math.fround(0.0001);
const tweenZeroOneShotStartPosition = Math.fround(0.001);
const oneFrameClipTweenZeroTweenRate = Math.fround(10);

export function tweenZeroStartPosition(mode: "loop" | "once"): number {
  return mode === "loop" ? tweenZeroLoopStartPosition : tweenZeroOneShotStartPosition;
}

export interface NativeClipStart {
  readonly position: number;
  readonly tweenRate: number;
}

export function nativeClipStartOf(mode: "loop" | "once", frameCount: number, tweenSeconds: number): NativeClipStart {
  const tween = Math.fround(tweenSeconds);
  if (frameCount === 1) return { position: -1, tweenRate: tween > 0 ? Math.fround(1 / tween) : oneFrameClipTweenZeroTweenRate };
  if (tween > 0) return { position: Math.fround(-1 / frameCount), tweenRate: Math.fround(1 / (frameCount * tween)) };
  return { position: tweenZeroStartPosition(mode), tweenRate: 0 };
}

export function nativeUpdateAnimationClipOf(timing: NativeClipTiming, mode: "loop" | "once", start: NativeClipStart, playRate: number,
  notifies: readonly NativeClipNotify[]): UpdateAnimationClip {
  const oneFrameClip = timing.frameCount === 1;
  return { channelRate: oneFrameClip ? 0 : nativeChannelRate(playRate, timing.durationSeconds), tweenRate: start.tweenRate,
    lastPosition: nativeLastPosition(timing), looping: mode === "loop", notifies: oneFrameClip ? [] : notifies };
}

function requireNonNegativeSeconds(deltaSeconds: number): void {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
}

export function createNativeClipPlayback(group: AnimationGroup, timing: NativeClipTiming, mode: "loop" | "once" = "loop", tweenSeconds = 0,
  notifies: readonly NativeClipNotify[] = []): NativeClipPlayback {
  validateNativeClipTiming(group, timing);
  if (!(Number.isFinite(tweenSeconds) && tweenSeconds >= 0)) throw new Error("Native clip tween must be finite and non-negative.");
  if (!notifies.every(notify => Number.isFinite(notify.normalizedTime))) throw new Error("Native clip notify times must be finite.");
  const durationSeconds = timing.durationSeconds, frameCount = timing.frameCount, endKeyTimeSeconds = oneShotEndKeyTimeSeconds(timing);
  const lastPosition = nativeLastPosition(timing), start = nativeClipStartOf(mode, frameCount, tweenSeconds);
  const writers = group.targetedAnimations.map(({ animation, target }) => createNativeChannelWriter(animation, target, tweenSeconds > 0));
  const looping = mode === "loop";
  let position = start.position, completedLoops = 0, playing = false, animEnded = false;
  let firedNotifiesOfLastAdvance: readonly FiredClipNotify[] = [], animEndLeftoverOfLastAdvance: UpdateAnimationLeftover | null = null;
  const completed = () => animEnded;
  const timeSeconds = () => Math.max(position, 0) * durationSeconds;
  const elapsedSeconds = () => looping ? completedLoops * durationSeconds + timeSeconds() : timeSeconds();
  const sampleSeconds = () => !looping && position >= lastPosition ? endKeyTimeSeconds : timeSeconds();
  const apply = () => {
    if (position < 0) { const weight = 1 - position / start.position; for (const writer of writers) writeTweenFrame(writer, weight); return; }
    const seconds = sampleSeconds();
    for (const writer of writers) writeTrackFrame(writer, seconds * writer.framesPerSecond, durationSeconds * writer.framesPerSecond);
  };
  group.stop(); apply();
  return {
    durationSeconds,
    get timeSeconds() { return timeSeconds(); },
    get loopCount() { return looping ? completedLoops : 0; },
    get elapsedSeconds() { return elapsedSeconds(); },
    get firedNotifiesOfLastAdvance() { return firedNotifiesOfLastAdvance; },
    get animEndLeftoverOfLastAdvance() { return animEndLeftoverOfLastAdvance; },
    get looping() { return looping; },
    get completed() { return completed(); },
    get playing() { return playing; },
    play: () => { if (!completed()) playing = true; },
    pause: () => { playing = false; },
    seek(seekSeconds) {
      requireNonNegativeSeconds(seekSeconds);
      const wrappedSeconds = looping ? seekSeconds % durationSeconds : seekSeconds;
      position = looping ? wrappedSeconds / durationSeconds : Math.min(seekSeconds / durationSeconds, lastPosition);
      completedLoops = looping ? Math.round((seekSeconds - wrappedSeconds) / durationSeconds) : 0;
      animEnded = !looping && position >= lastPosition;
      firedNotifiesOfLastAdvance = []; animEndLeftoverOfLastAdvance = null;
      if (completed()) playing = false;
      apply();
    },
    advance(deltaSeconds, playRate = 1, roundBudget = updateAnimationRoundLimit) {
      requireNonNegativeSeconds(deltaSeconds);
      if (!(Number.isFinite(playRate) && playRate > 0)) throw new Error("Native play rate must be finite and positive.");
      if (!playing) { firedNotifiesOfLastAdvance = []; animEndLeftoverOfLastAdvance = null; return; }
      const outcome = runUpdateAnimationRounds({ position, completedLoops }, nativeUpdateAnimationClipOf(timing, mode, start, playRate, notifies), deltaSeconds,
        roundBudget);
      position = outcome.position; completedLoops = outcome.completedLoops; firedNotifiesOfLastAdvance = outcome.fired;
      animEndLeftoverOfLastAdvance = outcome.animEnd ? { leftSeconds: outcome.leftAtAnimEnd, roundBudget: roundBudget - outcome.rounds.length } : null;
      if (outcome.animEnd) { animEnded = true; playing = false; }
      apply();
    },
  };
}
