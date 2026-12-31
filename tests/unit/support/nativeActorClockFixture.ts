import type { NativeActorClock, NativeActorFiredNotify } from "../../../src/assets/native/NativeActor";
import { nativeChannelRate, nativeLastPosition, tweenZeroStartPosition } from "../../../src/assets/package/nativeClipPlayback";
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

export function nativeClipClockStepper(stepped: NativeClipClockStepperClip, startPosition = tweenZeroStartPosition(stepped.mode)): NativeClipClockStepper {
  const { clip, durationSeconds, mode } = stepped, looping = mode === "loop", lastPosition = nativeLastPosition(stepped);
  let channel = { position: startPosition, completedLoops: 0 }, reachedLastPosition = false;
  const elapsedOf = (position: number, completedLoops: number) => looping ? completedLoops * durationSeconds + position * durationSeconds : position * durationSeconds;
  const clockOf = (firedNotifies: readonly NativeActorFiredNotify[]): NativeActorClock => ({ clip, mode, elapsedSeconds: elapsedOf(channel.position, channel.completedLoops),
    updateSerial: lastUpdateSerial, firedNotifies, durationSeconds, playing: !reachedLastPosition, completed: reachedLastPosition });
  let clock = clockOf([]);
  return {
    get clock() { return clock; },
    advance(deltaSeconds, playRate = 1) {
      lastUpdateSerial += 1;
      if (reachedLastPosition) return clock = clockOf([]);
      const outcome = runUpdateAnimationRounds(channel, { channelRate: nativeChannelRate(playRate, durationSeconds), lastPosition, looping, notifies: stepped.notifies },
        deltaSeconds);
      channel = { position: outcome.position, completedLoops: outcome.completedLoops };
      reachedLastPosition = outcome.reachedLastPosition;
      return clock = clockOf(outcome.fired.map(fired => firedNotifyOf(clip, fired.eventOrdinal, elapsedOf(fired.normalizedTime, fired.completedLoops))));
    },
  };
}
