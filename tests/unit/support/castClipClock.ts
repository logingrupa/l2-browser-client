import type { ActorClip, ActorClipPlayRequest } from "../../../src/animation/actorClipPlayback";
import type { NativeActorClock } from "../../../src/assets/native/NativeActor";
import { nativeClipNotifiesOfClip } from "../../../src/assets/native/actorClipEvents";
import { nativeLastPosition, tweenZeroStartPosition } from "../../../src/assets/package/nativeClipPlayback";
import { runUpdateAnimationRounds, type UpdateAnimationChannel } from "../../../src/assets/package/nativeUpdateAnimationRounds";
import { firedNotifyOf, nativeActorClockOf, nativeClipClockStepper, type NativeClipClockStepper } from "./nativeActorClockFixture";

const servedCastClipSourceRate = 30;

function servedCastClipFrameCount(clip: ActorClip): number {
  const frameCount = Math.round(clip.durationSeconds * servedCastClipSourceRate);
  if (frameCount / servedCastClipSourceRate !== clip.durationSeconds) {
    throw new Error(`The cast clip fixture ${clip.name} lasts ${clip.durationSeconds} s, not a whole frame count at the served source rate ${servedCastClipSourceRate}.`);
  }
  return frameCount;
}

export function castClipClockStepperOf(clip: ActorClip, mode: NativeActorClock["mode"], tweenSeconds: number): NativeClipClockStepper {
  return nativeClipClockStepper({ clip: clip.name, durationSeconds: clip.durationSeconds, frameCount: servedCastClipFrameCount(clip), mode,
    notifies: nativeClipNotifiesOfClip(clip.events, clip.name) }, tweenSeconds === 0 ? tweenZeroStartPosition(mode) : 0);
}

export function castClipClockStepperOfPlay(clip: ActorClip, request: ActorClipPlayRequest | undefined): NativeClipClockStepper {
  return castClipClockStepperOf(clip, request?.loop ? "loop" : "once", request?.tweenSeconds ?? 0);
}

interface ShownOnceClip {
  readonly clip: ActorClip;
  readonly lastPosition: number;
  channel: UpdateAnimationChannel;
  reachedLastPosition: boolean;
}

export type OnceClipShownAt = (clip: ActorClip, elapsedSeconds: number) => NativeActorClock;

export function onceClipUpdatesToStoredPositions(): OnceClipShownAt {
  let shown: ShownOnceClip | null = null;
  return (clip, elapsedSeconds) => {
    const storedPosition = Math.fround(elapsedSeconds / clip.durationSeconds);
    if (shown === null || shown.clip.name !== clip.name || storedPosition < shown.channel.position) {
      shown = { clip, lastPosition: nativeLastPosition({ durationSeconds: clip.durationSeconds, frameCount: servedCastClipFrameCount(clip) }),
        channel: { position: 0, completedLoops: 0 }, reachedLastPosition: false };
    }
    const updated = shown;
    const outcome = updated.reachedLastPosition ? null : runUpdateAnimationRounds(updated.channel, { channelRate: storedPosition - updated.channel.position,
      lastPosition: updated.lastPosition, looping: false, notifies: nativeClipNotifiesOfClip(clip.events, clip.name) }, 1);
    if (outcome !== null) { updated.channel = outcome; updated.reachedLastPosition = outcome.reachedLastPosition; }
    const firedNotifies = (outcome?.fired ?? []).map(fired => firedNotifyOf(clip.name, fired.eventOrdinal, fired.normalizedTime * clip.durationSeconds));
    return { ...nativeActorClockOf(clip.name, updated.channel.position * clip.durationSeconds, clip.durationSeconds, "once", firedNotifies),
      playing: !updated.reachedLastPosition, completed: updated.reachedLastPosition };
  };
}

const float32HalfUnitBelowOne = 2 ** -25;
const float32RateTimesStepRounding = 2 ** -23;

export function float32ClipClockDriftCastSeconds(clipUpdates: number, clipDurationSeconds: number, playRate: number): number {
  return (clipUpdates * float32HalfUnitBelowOne + float32RateTimesStepRounding) * clipDurationSeconds / playRate;
}
