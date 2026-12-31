import type { NativeActorClock } from "../assets/native/nativeActorChannelZero";

export interface FiredNotifyCue {
  readonly eventOrdinal: number;
}

export interface FiredClipCue<Cue extends FiredNotifyCue> {
  readonly cue: Cue;
  readonly elapsedSeconds: number;
}

export interface FiredNotifyCueReader<Cue extends FiredNotifyCue> {
  firedCues(clock: NativeActorClock | null): readonly FiredClipCue<Cue>[];
}

export function createFiredNotifyCueReader<Cue extends FiredNotifyCue>(cuesOfClip: (clip: string) => readonly Cue[],
  clockAlreadyRead: NativeActorClock | null = null): FiredNotifyCueReader<Cue> {
  let readUpdateSerial: number | null = clockAlreadyRead?.updateSerial ?? null;
  return {
    firedCues(clock) {
      if (clock === null || clock.updateSerial === readUpdateSerial) return [];
      readUpdateSerial = clock.updateSerial;
      return clock.firedNotifies.flatMap(fired => cuesOfClip(fired.clip).filter(cue => cue.eventOrdinal === fired.eventOrdinal)
        .map(cue => ({ cue, elapsedSeconds: fired.elapsedSeconds })));
    },
  };
}
