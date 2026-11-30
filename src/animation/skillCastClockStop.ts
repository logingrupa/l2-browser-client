import type { SkillCastStageRunner } from "./skillCastStageRunner";

export type SkillCastClockStop =
  | { readonly cast: number; readonly kind: "cast-seconds"; readonly castSeconds: number }
  | { readonly cast: number; readonly kind: "shot" };

export interface PlayedSkillCast {
  readonly cast: number;
  readonly runner: Pick<SkillCastStageRunner, "castSeconds" | "castSecondsUntilNextShot" | "transitions">;
}

function shotOf(played: PlayedSkillCast) {
  return played.runner.transitions.find(transition => transition.kind === "shot");
}

export function skillCastClockStopReached(stop: SkillCastClockStop, played: PlayedSkillCast | null): boolean {
  if (played === null || played.cast !== stop.cast) return false;
  return stop.kind === "shot" ? shotOf(played) !== undefined : played.runner.castSeconds >= stop.castSeconds;
}

export function skillCastClockStep(stop: SkillCastClockStop | null, played: PlayedSkillCast | null, frameSeconds: number): number {
  if (stop === null || played === null || played.cast !== stop.cast) return frameSeconds;
  if (skillCastClockStopReached(stop, played)) return 0;
  return Math.min(frameSeconds, stop.kind === "shot" ? played.runner.castSecondsUntilNextShot : stop.castSeconds - played.runner.castSeconds);
}

export function skillCastClockStopRefusal(stop: SkillCastClockStop, playedCasts: number, played: PlayedSkillCast | null): string | null {
  if (stop.kind === "cast-seconds" && !(Number.isFinite(stop.castSeconds) && stop.castSeconds >= 0)) {
    return `A cast clock stop needs finite, non-negative cast seconds, not ${stop.castSeconds}.`;
  }
  if (stop.cast !== playedCasts && stop.cast !== playedCasts + 1) {
    return `Cast ${stop.cast} is neither the played cast ${playedCasts} nor the next cast ${playedCasts + 1}.`;
  }
  if (played === null || played.cast !== stop.cast) return null;
  const castSeconds = played.runner.castSeconds;
  if (stop.kind === "cast-seconds" && castSeconds > stop.castSeconds) {
    return `Cast ${stop.cast} is at ${castSeconds} s, past the ${stop.castSeconds} s stop.`;
  }
  const shot = shotOf(played);
  if (stop.kind === "shot" && shot !== undefined && castSeconds > shot.atSeconds) {
    return `Cast ${stop.cast} is at ${castSeconds} s, past its shot at ${shot.atSeconds} s.`;
  }
  return null;
}
