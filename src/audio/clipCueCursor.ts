import type { NativeActorClock } from "../assets/native/NativeActor";
import { lastLoopPassAtOrBefore, loopOccurrenceSeconds } from "../assets/package/clipLoopPasses";

export interface ClipTimedCue {
  readonly timeSeconds: number;
}

export interface PassedClipCue<Cue extends ClipTimedCue> {
  readonly cue: Cue;
  readonly offsetSeconds: number;
}

export interface ClipCueCursor<Cue extends ClipTimedCue> {
  passedCues(clock: NativeActorClock | null): readonly PassedClipCue<Cue>[];
  reset(): void;
}

interface ClipGeneration {
  readonly clip: string;
  readonly mode: NativeActorClock["mode"];
  readonly durationSeconds: number;
  cursorSeconds: number;
}

function latestOccurrenceSeconds(cueSeconds: number, clock: NativeActorClock, endSeconds: number): number | null {
  if (cueSeconds > endSeconds) return null;
  if (clock.mode === "once") return cueSeconds;
  return loopOccurrenceSeconds(cueSeconds, clock.durationSeconds, lastLoopPassAtOrBefore(cueSeconds, clock.durationSeconds, endSeconds));
}

function continuesGeneration(generation: ClipGeneration | null, clip: string, clock: NativeActorClock): generation is ClipGeneration {
  return !!generation && generation.clip === clip && generation.mode === clock.mode &&
    generation.durationSeconds === clock.durationSeconds && clock.notifyElapsedSeconds >= generation.cursorSeconds;
}

export function createClipCueCursor<Cue extends ClipTimedCue>(cuesOfClip: (clip: string) => readonly Cue[]): ClipCueCursor<Cue> {
  let generation: ClipGeneration | null = null;
  return {
    passedCues(clock) {
      const clip = clock?.clip ?? null;
      if (!clock || clip === null || !Number.isFinite(clock.notifyElapsedSeconds) || !(clock.durationSeconds > 0)) { generation = null; return []; }
      const continuedGeneration = continuesGeneration(generation, clip, clock) ? generation : null;
      const current: ClipGeneration = continuedGeneration
        ?? { clip, mode: clock.mode, durationSeconds: clock.durationSeconds, cursorSeconds: Number.NEGATIVE_INFINITY };
      generation = current;
      const endSeconds = clock.notifyElapsedSeconds;
      const passed: { cue: Cue; offsetSeconds: number; occurrenceSeconds: number }[] = [];
      for (const cue of cuesOfClip(clip)) {
        const occurrenceSeconds = latestOccurrenceSeconds(cue.timeSeconds, clock, endSeconds);
        if (occurrenceSeconds === null || occurrenceSeconds <= current.cursorSeconds) continue;
        passed.push({ cue, offsetSeconds: endSeconds - occurrenceSeconds, occurrenceSeconds });
      }
      current.cursorSeconds = endSeconds;
      if (!clock.playing && !(continuedGeneration !== null && clock.completed)) return [];
      return passed.sort((first, second) => first.occurrenceSeconds - second.occurrenceSeconds).map(({ cue, offsetSeconds }) => ({ cue, offsetSeconds }));
    },
    reset() { generation = null; },
  };
}
