import type { NativeActorClock } from "../../../src/assets/native/NativeActor";

export function nativeActorClockOf(clip: string, elapsedSeconds: number, durationSeconds: number, mode: NativeActorClock["mode"] = "once"): NativeActorClock {
  const completed = mode === "once" && elapsedSeconds >= durationSeconds;
  return { clip, mode, elapsedSeconds, notifyElapsedSeconds: elapsedSeconds, durationSeconds, playing: !completed, completed };
}
