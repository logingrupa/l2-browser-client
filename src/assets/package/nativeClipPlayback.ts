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
  advance(deltaSeconds: number, playRate?: number): void;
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

function nativeLastPosition(timing: NativeClipTiming): number {
  return Math.fround(1 - 1 / timing.frameCount);
}

export const nativeClipNotifyStepSource = "RW-17b q3 68f12a5b, q4 911b30c4 and q5 2f3d90ad (rea-deliveries/20261231-skeletal-layout-rw17b, "
  + "manifest e166455c), correcting RW-7 q6: PlayAnim 0x106b2fa0 stores the channel rate F(fps / numFrames * rate) and the last position "
  + "F(1 - 1/numFrames) as float32 from the float rate argument, and a one-shot played with tween 0 starts at F(0.001); UpdateAnimation 0x106ba890 runs at most 4 rounds; "
  + "each adds rate * F(dt) to the normalized position at x87 53-bit precision (q4, control word 0x027f) and stores it as float32 "
  + "(fadd, fstp dword at 0x106baab0), collects every notify of the clip with old < time <= that stored position (fld dword, fcompp; "
  + "0x106bab70 to 0x106babca), keeps the first AttackShot of that hit list in list order and removes every later AttackShot (0x10307dd3) and "
  + "every BoneScale (0x10306e83) from it (0x106babd4 to 0x106bac51, disassembled in rea-deliveries/20261230-cast-timing-rw7 q6.json e0a8729d: at most one AttackShot an update, BoneScale dropped), then fires "
  + "the rest in list order, each moving the position to its time (0x106bacae), so the position ends at the last kept notify in list order and "
  + "the rest of that update is dropped; a removed notify neither fires nor moves the position; 1366 of the 3759 client clips with notifies list "
  + "them out of time order (all 19 E:/Lineage2-client/Animations packages read through ue2.read_animation_events), so the one-shot notify window "
  + "keeps the highest fired time and never moves back with the position; a loop wraps at 1 and carries the rest into the next round only when no notify fired; a one-shot whose stored "
  + "position is at or past its last position stops there with AnimEnd (0x106bad1f). ActiveTime does not lose the dropped time. Every "
  + "positionAfter of the ten notify-end-steps.json cases is F(previousPosition + channelRate * F(dt)).";
const updateAnimationRoundLimit = 4;
const tweenZeroOneShotStartPosition = Math.fround(0.001);

export type NativeClipNotifyHitListRole = "attack-shot" | "bone-scale" | "other";

export interface NativeClipNotify {
  readonly normalizedTime: number;
  readonly hitListRole: NativeClipNotifyHitListRole;
}

interface NotifyStep {
  readonly position: number;
  readonly notifyWindow: number;
  readonly crossedNotify: boolean;
}

function hitListWithOneAttackShotAndNoBoneScale(crossed: readonly NativeClipNotify[]): readonly NativeClipNotify[] {
  let attackShotKept = false;
  return crossed.filter(notify => {
    if (notify.hitListRole === "bone-scale") return false;
    if (notify.hitListRole !== "attack-shot") return true;
    if (attackShotKept) return false;
    attackShotKept = true;
    return true;
  });
}

function notifyStep(oldPosition: number, channelStep: number, notifies: readonly NativeClipNotify[]): NotifyStep {
  const storedPosition = Math.fround(oldPosition + channelStep);
  const hitList = hitListWithOneAttackShotAndNoBoneScale(notifies.filter(notify => oldPosition < notify.normalizedTime && notify.normalizedTime <= storedPosition));
  if (hitList.length === 0) return { position: storedPosition, notifyWindow: storedPosition, crossedNotify: false };
  return { position: hitList.at(-1)!.normalizedTime, notifyWindow: Math.max(...hitList.map(notify => notify.normalizedTime)), crossedNotify: true };
}

function startPositionOf(mode: "loop" | "once", tweenSeconds: number): number {
  return mode === "once" && tweenSeconds === 0 ? tweenZeroOneShotStartPosition : 0;
}

function requireNonNegativeSeconds(deltaSeconds: number): void {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
}

export function createNativeClipPlayback(group: AnimationGroup, timing: NativeClipTiming, mode: "loop" | "once" = "loop", tweenSeconds = 0,
  notifies: readonly NativeClipNotify[] = []): NativeClipPlayback {
  validateNativeClipTiming(group, timing);
  if (!(Number.isFinite(tweenSeconds) && tweenSeconds >= 0)) throw new Error("Native clip tween must be finite and non-negative.");
  if (!notifies.every(notify => Number.isFinite(notify.normalizedTime))) throw new Error("Native clip notify times must be finite.");
  const durationSeconds = timing.durationSeconds, endKeyTimeSeconds = oneShotEndKeyTimeSeconds(timing), lastPosition = nativeLastPosition(timing);
  const writers = group.targetedAnimations.map(({ animation, target }) => createNativeChannelWriter(animation, target, tweenSeconds > 0));
  const looping = mode === "loop";
  let position = startPositionOf(mode, tweenSeconds), oneShotNotifyWindow = position, completedLoops = 0, playing = false, tweenRemainingSeconds = tweenSeconds;
  const completed = () => !looping && tweenRemainingSeconds <= 0 && position >= lastPosition;
  const timeSeconds = () => position * durationSeconds;
  const elapsedSeconds = () => looping ? completedLoops * durationSeconds + timeSeconds() : timeSeconds();
  const sampleSeconds = () => completed() ? endKeyTimeSeconds : timeSeconds();
  const tweenWeight = () => tweenRemainingSeconds > 0 ? 1 - tweenRemainingSeconds / tweenSeconds : 1;
  const apply = () => {
    if (tweenRemainingSeconds > 0) { const weight = tweenWeight(); for (const writer of writers) writeTweenFrame(writer, weight); return; }
    const seconds = sampleSeconds();
    for (const writer of writers) writeTrackFrame(writer, seconds * writer.framesPerSecond, durationSeconds * writer.framesPerSecond);
  };
  const advanceLoopRounds = (channelStep: number) => {
    let remaining = channelStep;
    for (let round = 0; round < updateAnimationRoundLimit; round += 1) {
      const step = notifyStep(position, remaining, notifies);
      position = step.position;
      if (position < 1) return;
      completedLoops += 1;
      if (step.crossedNotify) { position = Math.fround(position - 1); return; }
      remaining = position - 1; position = 0;
    }
  };
  const advanceOneShot = (channelStep: number) => {
    const step = notifyStep(position, channelStep, notifies);
    position = Math.min(step.position, lastPosition);
    oneShotNotifyWindow = Math.max(oneShotNotifyWindow, step.notifyWindow);
  };
  group.stop(); apply();
  return {
    durationSeconds,
    get timeSeconds() { return timeSeconds(); },
    get loopCount() { return looping ? completedLoops : 0; },
    get elapsedSeconds() { return elapsedSeconds(); },
    get notifyElapsedSeconds() { return looping ? elapsedSeconds() : oneShotNotifyWindow * durationSeconds; },
    get looping() { return looping; },
    get completed() { return completed(); },
    get playing() { return playing; },
    play: () => { if (!completed()) playing = true; },
    restart: () => { position = 0; oneShotNotifyWindow = 0; completedLoops = 0; playing = true; tweenRemainingSeconds = 0; apply(); },
    pause: () => { playing = false; },
    seek(seekSeconds) {
      requireNonNegativeSeconds(seekSeconds);
      const wrappedSeconds = looping ? seekSeconds % durationSeconds : seekSeconds;
      position = looping ? wrappedSeconds / durationSeconds : Math.min(seekSeconds / durationSeconds, lastPosition);
      completedLoops = looping ? Math.round((seekSeconds - wrappedSeconds) / durationSeconds) : 0;
      oneShotNotifyWindow = position;
      tweenRemainingSeconds = 0;
      if (completed()) playing = false;
      apply();
    },
    advanceTween(deltaSeconds) {
      requireNonNegativeSeconds(deltaSeconds);
      if (!playing || tweenRemainingSeconds <= 0) return deltaSeconds;
      const spentSeconds = Math.min(tweenRemainingSeconds, deltaSeconds);
      tweenRemainingSeconds -= spentSeconds;
      apply();
      return deltaSeconds - spentSeconds;
    },
    advance(deltaSeconds, playRate = 1) {
      requireNonNegativeSeconds(deltaSeconds);
      if (!(Number.isFinite(playRate) && playRate > 0)) throw new Error("Native play rate must be finite and positive.");
      if (!playing) return;
      const channelStep = Math.fround(Math.fround(playRate) / durationSeconds) * Math.fround(deltaSeconds);
      if (looping) advanceLoopRounds(channelStep); else advanceOneShot(channelStep);
      if (completed()) playing = false;
      apply();
    },
  };
}
