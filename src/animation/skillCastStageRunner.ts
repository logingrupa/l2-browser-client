import type { ActorClipClock } from "./actorClipPlayback";
import type { SkillCastAttackShot, SkillCastSchedule } from "./skillCastSchedule";

export type SkillCastStopReason = "superseded" | "native-action-stop";

export type SkillCastStageTransition =
  | { readonly kind: "init"; readonly atSeconds: number; readonly shotTimeSeconds: number; readonly magicType: number }
  | { readonly kind: "slice"; readonly atSeconds: number; readonly slice: number; readonly clip: string }
  | { readonly kind: "shot"; readonly atSeconds: number; readonly clipSeconds: number; readonly notifyClipSeconds: number; readonly pending: 1 | 2 }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "slice-end"; readonly effectEntries: "released-to-lifespan-or-auto-destroy" }
  | { readonly kind: "ended"; readonly atSeconds: null; readonly reason: "clip-replaced"; readonly effectEntries: "stop-or-cancel-unmapped" }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "superseded"; readonly effectEntries: "superseding-cast-magic-stop-unported" }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "native-action-stop"; readonly effectEntries: "destroyed-by-magic-stop" };

export interface SkillCastStageRunner {
  readonly transitions: readonly SkillCastStageTransition[];
  readonly ended: boolean;
  readonly castSeconds: number;
  readonly castSecondsUntilNextShot: number;
  observe(clock: ActorClipClock | null, elapsedSeconds: number): readonly SkillCastStageTransition[];
  stop(reason: SkillCastStopReason): SkillCastStageTransition | null;
}

function stoppedTransitionOf(reason: SkillCastStopReason, atSeconds: number): SkillCastStageTransition {
  if (reason === "superseded") return { kind: "ended", atSeconds, reason, effectEntries: "superseding-cast-magic-stop-unported" };
  return { kind: "ended", atSeconds, reason, effectEntries: "destroyed-by-magic-stop" };
}

export function startSkillCastStages(schedule: SkillCastSchedule, hasTarget: boolean, magicType: number): SkillCastStageRunner {
  const transitions: SkillCastStageTransition[] = [{ kind: "init", atSeconds: 0, shotTimeSeconds: schedule.shotTimeSeconds, magicType }];
  const lastSlice = schedule.slices.length - 1;
  let castSeconds = 0, activeSlice = 0, clipCursorSeconds = Number.NEGATIVE_INFINITY, ended = false;
  const record = (fresh: SkillCastStageTransition[], transition: SkillCastStageTransition) => {
    fresh.push(transition); transitions.push(transition);
    if (transition.kind === "ended") ended = true;
  };
  const firstCrossedShotOf = (attackShots: readonly SkillCastAttackShot[], clipSeconds: number): SkillCastAttackShot | undefined =>
    hasTarget ? attackShots.find(shot => shot.clipSeconds > clipCursorSeconds && shot.clipSeconds <= clipSeconds) : undefined;
  const castSecondsUntilNextShot = (): number => {
    const nextShot = ended || !hasTarget ? undefined : schedule.slices[activeSlice]!.attackShots.find(shot => shot.clipSeconds > clipCursorSeconds);
    return nextShot === undefined ? Number.POSITIVE_INFINITY : (nextShot.clipSeconds - Math.max(clipCursorSeconds, 0)) / schedule.playRate;
  };
  const observeActiveSliceClip = (fresh: SkillCastStageTransition[], clock: ActorClipClock | null) => {
    const slice = schedule.slices[activeSlice]!;
    if (slice.clip === null) return;
    if (clock === null || clock.clip !== slice.clip || clock.elapsedSeconds < clipCursorSeconds) {
      record(fresh, { kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" });
      return;
    }
    const clipSeconds = clock.elapsedSeconds, crossedShot = firstCrossedShotOf(slice.attackShots, clipSeconds);
    clipCursorSeconds = clipSeconds;
    if (crossedShot === undefined) return;
    record(fresh, { kind: "shot", atSeconds: castSeconds, clipSeconds, notifyClipSeconds: crossedShot.clipSeconds,
      pending: crossedShot.notify === schedule.lastShotName ? 2 : 1 });
  };
  const advanceOneSlice = (fresh: SkillCastStageTransition[]) => {
    do activeSlice += 1; while (activeSlice <= lastSlice && !(schedule.aniDuesSeconds[activeSlice]! > 0));
    if (activeSlice > lastSlice) {
      activeSlice = lastSlice;
      record(fresh, { kind: "ended", atSeconds: castSeconds, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
      return;
    }
    clipCursorSeconds = Number.NEGATIVE_INFINITY;
    const clip = schedule.slices[activeSlice]!.clip;
    if (clip !== null) record(fresh, { kind: "slice", atSeconds: castSeconds, slice: activeSlice, clip });
  };
  return {
    transitions,
    get ended() { return ended; },
    get castSeconds() { return castSeconds; },
    get castSecondsUntilNextShot() { return castSecondsUntilNextShot(); },
    observe(clock, elapsedSeconds) {
      castSeconds += elapsedSeconds;
      if (ended) return [];
      const fresh: SkillCastStageTransition[] = [];
      observeActiveSliceClip(fresh, clock);
      if (!ended && castSeconds > schedule.aniDuesSeconds[activeSlice]!) advanceOneSlice(fresh);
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
