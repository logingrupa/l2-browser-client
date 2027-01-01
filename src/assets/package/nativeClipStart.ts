import type { NativeClipNotify, UpdateAnimationClip } from "./nativeUpdateAnimationRounds";

export interface NativeClipTiming {
  readonly durationSeconds: number;
  readonly frameCount: number;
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
