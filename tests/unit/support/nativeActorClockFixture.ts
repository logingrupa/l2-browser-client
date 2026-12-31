import type { NativeActorClock, NativeActorFiredNotify } from "../../../src/assets/native/NativeActor";
import { nativeChannelRate, nativeClipStartOf, nativeLastPosition, type NativeClipStart } from "../../../src/assets/package/nativeClipPlayback";
import { runUpdateAnimationRounds, type NativeClipNotify } from "../../../src/assets/package/nativeUpdateAnimationRounds";

let lastUpdateSerial = 0;

export function firedNotifyOf(clip: string, eventOrdinal: number, elapsedSeconds: number): NativeActorFiredNotify {
  return { clip, eventOrdinal, elapsedSeconds };
}

export function nativeActorClockOf(clip: string, elapsedSeconds: number, durationSeconds: number, mode: NativeActorClock["mode"] = "once",
  firedNotifies: readonly NativeActorFiredNotify[] = []): NativeActorClock {
  const completed = mode === "once" && elapsedSeconds >= durationSeconds;
  lastUpdateSerial += 1;
  return { clip, mode, elapsedSeconds, updateSerial: lastUpdateSerial, firedNotifies, durationSeconds, playing: !completed, completed };
}

export interface NativeClipClockStepper {
  readonly clock: NativeActorClock;
  advance(deltaSeconds: number, playRate?: number): NativeActorClock;
}

export interface NativeClipClockStepperClip {
  readonly clip: string;
  readonly durationSeconds: number;
  readonly frameCount: number;
  readonly mode: NativeActorClock["mode"];
  readonly notifies: readonly NativeClipNotify[];
}

export function nativeClipClockStepper(stepped: NativeClipClockStepperClip,
  start: NativeClipStart = nativeClipStartOf(stepped.mode, stepped.frameCount, 0)): NativeClipClockStepper {
  const { clip, durationSeconds, mode } = stepped, looping = mode === "loop", lastPosition = nativeLastPosition(stepped);
  const oneFrameClip = stepped.frameCount === 1, notifies = oneFrameClip ? [] : stepped.notifies;
  let channel = { position: start.position, completedLoops: 0 }, animEnded = false;
  const elapsedOf = (position: number, completedLoops: number) => (looping ? completedLoops * durationSeconds : 0) + Math.max(position, 0) * durationSeconds;
  const clockOf = (firedNotifies: readonly NativeActorFiredNotify[]): NativeActorClock => ({ clip, mode, elapsedSeconds: elapsedOf(channel.position, channel.completedLoops),
    updateSerial: lastUpdateSerial, firedNotifies, durationSeconds, playing: !animEnded, completed: animEnded });
  let clock = clockOf([]);
  return {
    get clock() { return clock; },
    advance(deltaSeconds, playRate = 1) {
      lastUpdateSerial += 1;
      if (animEnded) return clock = clockOf([]);
      const channelRate = oneFrameClip ? 0 : nativeChannelRate(playRate, durationSeconds);
      const outcome = runUpdateAnimationRounds(channel, { channelRate, tweenRate: start.tweenRate, lastPosition, looping, notifies }, deltaSeconds);
      channel = { position: outcome.position, completedLoops: outcome.completedLoops };
      animEnded = outcome.animEnd;
      return clock = clockOf(outcome.fired.map(fired => firedNotifyOf(clip, fired.eventOrdinal, elapsedOf(fired.normalizedTime, fired.completedLoops))));
    },
  };
}
