import type { NativeActorClock } from "../assets/native/nativeActorChannelZero";
import { createFiredNotifyCueReader } from "../audio/firedNotifyCueReader";
import { firstLoopPassAfter, loopOccurrenceSeconds } from "../assets/package/clipLoopPasses";
import type { SkillCastAttackShot, SkillCastSchedule } from "./skillCastSchedule";

export type SkillCastStopReason = "superseded" | "native-action-stop" | "magic-cancel";

export type SkillCastStageTransition =
  | { readonly kind: "init"; readonly atSeconds: number; readonly shotTimeSeconds: number; readonly magicType: number }
  | { readonly kind: "slice"; readonly atSeconds: number; readonly slice: number; readonly clip: string }
  | { readonly kind: "shot"; readonly atSeconds: number; readonly clipSeconds: number; readonly notifyClipSeconds: number; readonly pending: 1 | 2 }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "slice-end"; readonly effectEntries: "released-to-lifespan-or-auto-destroy" }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "superseded"; readonly effectEntries: "superseding-cast-magic-stop-unported" }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "native-action-stop"; readonly effectEntries: "destroyed-by-magic-stop" }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "magic-cancel"; readonly effectEntries: "destroyed-by-magic-cancel" };

export interface SkillCastStageRunner {
  readonly transitions: readonly SkillCastStageTransition[];
  readonly ended: boolean;
  readonly castSeconds: number;
  readonly castSecondsUntilNextShot: number;
  observe(clock: NativeActorClock | null, elapsedSeconds: number): readonly SkillCastStageTransition[];
  stop(reason: SkillCastStopReason): SkillCastStageTransition | null;
}

function stoppedTransitionOf(reason: SkillCastStopReason, atSeconds: number): SkillCastStageTransition {
  if (reason === "superseded") return { kind: "ended", atSeconds, reason, effectEntries: "superseding-cast-magic-stop-unported" };
  if (reason === "magic-cancel") return { kind: "ended", atSeconds, reason, effectEntries: "destroyed-by-magic-cancel" };
  return { kind: "ended", atSeconds, reason, effectEntries: "destroyed-by-magic-stop" };
}

interface AttackShotCue {
  readonly eventOrdinal: number;
  readonly shot: SkillCastAttackShot;
}

function nextShotClipSecondsAfter(attackShots: readonly SkillCastAttackShot[], clipSeconds: number, loopSeconds: number | null): number {
  let nextShotSeconds = Number.POSITIVE_INFINITY;
  for (const { clipSeconds: shotSeconds } of attackShots) {
    if (shotSeconds <= 0) continue;
    const occurrence = shotSeconds > clipSeconds || loopSeconds === null ? shotSeconds
      : loopOccurrenceSeconds(shotSeconds, loopSeconds, firstLoopPassAfter(shotSeconds, loopSeconds, clipSeconds));
    if (occurrence > clipSeconds) nextShotSeconds = Math.min(nextShotSeconds, occurrence);
  }
  return nextShotSeconds;
}

export function startSkillCastStages(schedule: SkillCastSchedule, hasTarget: boolean, magicType: number,
  casterClockAtCastStart: NativeActorClock | null = null): SkillCastStageRunner {
  const transitions: SkillCastStageTransition[] = [{ kind: "init", atSeconds: 0, shotTimeSeconds: schedule.shotTimeSeconds, magicType }];
  const lastSlice = schedule.slices.length - 1;
  const shotCuesOfSlices = schedule.slices.map(slice => slice.attackShots.map((shot): AttackShotCue => ({ eventOrdinal: shot.eventOrdinal, shot })));
  let castSeconds = 0, castSecondsAtTickEnd = 0, activeSlice = -1, clipCursorSeconds = Number.NEGATIVE_INFINITY, loopSecondsOfObservedClip: number | null = null, ended = false;
  const shotReader = createFiredNotifyCueReader(clip => activeSlice >= 0 && clip === schedule.slices[activeSlice]!.clip ? shotCuesOfSlices[activeSlice]! : [],
    casterClockAtCastStart);
  const record = (fresh: SkillCastStageTransition[], transition: SkillCastStageTransition) => {
    fresh.push(transition); transitions.push(transition);
    if (transition.kind === "ended") ended = true;
  };
  const castSecondsUntilNextShot = (): number => {
    if (ended || !hasTarget || activeSlice < 0) return Number.POSITIVE_INFINITY;
    const nextShotSeconds = nextShotClipSecondsAfter(schedule.slices[activeSlice]!.attackShots, clipCursorSeconds, loopSecondsOfObservedClip);
    return nextShotSeconds === Number.POSITIVE_INFINITY ? nextShotSeconds : (nextShotSeconds - Math.max(clipCursorSeconds, 0)) / schedule.playRate;
  };
  const observeActiveSliceClip = (fresh: SkillCastStageTransition[], clock: NativeActorClock | null) => {
    const firedShots = shotReader.firedCues(clock);
    if (activeSlice >= 0 && clock !== null && clock.clip === schedule.slices[activeSlice]!.clip) {
      clipCursorSeconds = clock.elapsedSeconds;
      loopSecondsOfObservedClip = clock.mode === "loop" ? clock.durationSeconds : null;
    }
    if (!hasTarget) return;
    for (const { cue: { shot }, elapsedSeconds } of firedShots) {
      record(fresh, { kind: "shot", atSeconds: castSecondsAtTickEnd, clipSeconds: elapsedSeconds, notifyClipSeconds: shot.clipSeconds,
        pending: shot.notify === schedule.lastShotName ? 2 : 1 });
    }
  };
  const advanceOneSlice = (fresh: SkillCastStageTransition[]) => {
    do activeSlice += 1; while (activeSlice <= lastSlice && !(schedule.aniDuesSeconds[activeSlice]! > 0));
    if (activeSlice > lastSlice) {
      activeSlice = lastSlice;
      record(fresh, { kind: "ended", atSeconds: castSecondsAtTickEnd, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
      return;
    }
    clipCursorSeconds = Number.NEGATIVE_INFINITY; loopSecondsOfObservedClip = null;
    const clip = schedule.slices[activeSlice]!.clip;
    if (clip !== null) record(fresh, { kind: "slice", atSeconds: castSecondsAtTickEnd, slice: activeSlice, clip });
  };
  return {
    transitions,
    get ended() { return ended; },
    get castSeconds() { return castSeconds; },
    get castSecondsUntilNextShot() { return castSecondsUntilNextShot(); },
    observe(clock, elapsedSeconds) {
      const fresh: SkillCastStageTransition[] = [];
      castSecondsAtTickEnd = castSeconds + elapsedSeconds;
      if (!ended) observeActiveSliceClip(fresh, clock);
      const dueOfActiveSlice = activeSlice < 0 ? Number.NEGATIVE_INFINITY : schedule.aniDuesSeconds[activeSlice]!;
      if (!ended && elapsedSeconds > 0 && castSeconds > dueOfActiveSlice) advanceOneSlice(fresh);
      castSeconds = castSecondsAtTickEnd;
      return fresh;
    },
    stop(reason) {
      if (ended) return null;
      const stopped = stoppedTransitionOf(reason, castSeconds);
      record([], stopped);
      return stopped;
    },
  };
}
