import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Animation } from "@babylonjs/core/Animations/animation";
import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { AnimationKeyInterpolation, type IAnimationKey } from "@babylonjs/core/Animations/animationKey";

export interface NativeClipPlayback {
  readonly durationSeconds: number;
  readonly tweenWeight: number;
  readonly timeSeconds: number;
  readonly loopCount: number;
  readonly elapsedSeconds: number;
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
  keyCursor: number;
}

export function validateNativeClipDuration(group: AnimationGroup, durationSeconds: number): void {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("Invalid native clip duration.");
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
  const drawnValue = drawnValueToTweenFrom(owner[property], firstValue, tweensFromDrawnPose);
  owner[property] = cloneKeyValue(firstValue);
  return { framesPerSecond: animation.framePerSecond, keys, owner, property, drawnValue, keyCursor: 0 };
}

function writeKeyValue(writer: NativeChannelWriter, value: NativeKeyValue): void {
  if (typeof value === "number") writer.owner[writer.property] = value;
  else (writer.owner[writer.property] as Vector3 & Quaternion).copyFrom(value as Vector3 & Quaternion);
}

function writeBlendedValue(writer: NativeChannelWriter, from: NativeKeyValue, to: NativeKeyValue, amount: number): void {
  const current = writer.owner[writer.property];
  if (from instanceof Quaternion) Quaternion.SlerpToRef(from, to as Quaternion, amount, current as Quaternion);
  else if (from instanceof Vector3) Vector3.LerpToRef(from, to as Vector3, amount, current as Vector3);
  else writer.owner[writer.property] = from + ((to as number) - from) * amount;
}

function writeTweenFrame(writer: NativeChannelWriter, weight: number): void {
  const firstValue = writer.keys[0]!.value as NativeKeyValue;
  if (writer.drawnValue === null) return writeKeyValue(writer, firstValue);
  writeBlendedValue(writer, writer.drawnValue, firstValue, weight);
  const current = writer.owner[writer.property];
  if (current instanceof Quaternion) current.normalize();
}

function writeFrameBetweenKeys(writer: NativeChannelWriter, frame: number): void {
  const keys = writer.keys, lastIndex = keys.length - 1;
  let key = writer.keyCursor;
  while (key >= 0 && frame < keys[key]!.frame) --key;
  while (key + 1 <= lastIndex && frame >= keys[key + 1]!.frame) ++key;
  writer.keyCursor = key;
  if (key < 0) return writeKeyValue(writer, keys[0]!.value as NativeKeyValue);
  if (key + 1 > lastIndex) return writeKeyValue(writer, keys[lastIndex]!.value as NativeKeyValue);
  const start = keys[key]!, end = keys[key + 1]!;
  writeBlendedValue(writer, start.value as NativeKeyValue, end.value as NativeKeyValue, (frame - start.frame) / (end.frame - start.frame));
}

function writeLoopingFrame(writer: NativeChannelWriter, timeSeconds: number, durationSeconds: number): void {
  const keys = writer.keys, first = keys[0]!, last = keys.at(-1)!;
  const frame = ((timeSeconds % durationSeconds) + durationSeconds) % durationSeconds * writer.framesPerSecond;
  if (keys.length === 1 || frame <= first.frame) return writeKeyValue(writer, first.value as NativeKeyValue);
  if (frame <= last.frame) return writeFrameBetweenKeys(writer, frame);
  const wrapEndFrame = durationSeconds * writer.framesPerSecond;
  if (wrapEndFrame <= last.frame) return writeKeyValue(writer, last.value as NativeKeyValue);
  writeBlendedValue(writer, last.value as NativeKeyValue, first.value as NativeKeyValue, (frame - last.frame) / (wrapEndFrame - last.frame));
}

function writeOneShotFrame(writer: NativeChannelWriter, timeSeconds: number, durationSeconds: number): void {
  const keys = writer.keys, first = keys[0]!, last = keys.at(-1)!;
  const frame = Math.max(0, Math.min(timeSeconds, durationSeconds)) * writer.framesPerSecond;
  if (keys.length === 1 || frame <= first.frame) return writeKeyValue(writer, first.value as NativeKeyValue);
  if (frame >= last.frame) return writeKeyValue(writer, last.value as NativeKeyValue);
  writeFrameBetweenKeys(writer, frame);
}

export function createNativeClipPlayback(group: AnimationGroup, durationSeconds: number, mode: "loop" | "once" = "loop", tweenSeconds = 0): NativeClipPlayback {
  validateNativeClipDuration(group, durationSeconds);
  if (!(Number.isFinite(tweenSeconds) && tweenSeconds >= 0)) throw new Error("Native clip tween must be finite and non-negative.");
  const writers = group.targetedAnimations.map(({ animation, target }) => createNativeChannelWriter(animation, target, tweenSeconds > 0));
  let elapsed = 0, playing = false, tweenRemainingSeconds = tweenSeconds;
  const looping = mode === "loop";
  const completed = () => !looping && elapsed >= durationSeconds;
  const tweenWeight = () => tweenRemainingSeconds > 0 ? 1 - tweenRemainingSeconds / tweenSeconds : 1;
  const writeFrame = looping ? writeLoopingFrame : writeOneShotFrame;
  const apply = () => {
    if (tweenRemainingSeconds > 0) { const weight = tweenWeight(); for (const writer of writers) writeTweenFrame(writer, weight); return; }
    for (const writer of writers) writeFrame(writer, elapsed, durationSeconds);
  };
  const endTween = () => { tweenRemainingSeconds = 0; };
  group.stop(); apply();
  return {
    durationSeconds,
    get tweenWeight() { return tweenWeight(); },
    get timeSeconds() { return looping ? elapsed % durationSeconds : elapsed; },
    get loopCount() { return looping ? Math.floor(elapsed / durationSeconds) : 0; },
    get elapsedSeconds() { return elapsed; },
    get looping() { return looping; },
    get completed() { return completed(); },
    get playing() { return playing; },
    play: () => { if (!completed()) playing = true; },
    restart: () => { elapsed = 0; playing = true; endTween(); apply(); },
    pause: () => { playing = false; },
    seek(timeSeconds) {
      if (!Number.isFinite(timeSeconds) || timeSeconds < 0) throw new Error("Native playback time must be finite and non-negative.");
      elapsed = looping ? timeSeconds : Math.min(timeSeconds, durationSeconds);
      if (completed()) playing = false;
      endTween(); apply();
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
      elapsed = looping ? elapsed + deltaSeconds : Math.min(elapsed + deltaSeconds, durationSeconds);
      if (completed()) playing = false;
      apply();
    },
  };
}
