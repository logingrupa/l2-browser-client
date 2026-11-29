import { attackShotNotifiesOf } from "../assets/native/nativeClipNotifies";
import type { ActorClip } from "./actorClipPlayback";

export const skillClipTweenSeconds = Math.fround(0.2);
export const skillCastScheduleGaps = [
  "skill-anim-tween-pose-blend-unported",
  "skill-cast-end-clear-or-cancel-unverified",
  "skill-cast-fallback-finalize-gate-unverified:LastShotName-after-Finalize",
] as const;

export interface SkillCastAttackShot {
  readonly notify: string;
  readonly clipSeconds: number;
}

export interface SkillCastSliceSchedule {
  readonly clip: string;
  readonly channel: 0;
  readonly loop: false;
  readonly durationSeconds: number;
  readonly hitTimeSeconds: number;
  readonly tweenSeconds: number;
  readonly magicSpeed: number;
  readonly lastShotName: string;
  readonly attackShots: readonly SkillCastAttackShot[];
  readonly shotTimeSeconds: number;
  readonly aniDuesSeconds: readonly [number];
}

export type SkillCastSliceScheduleRead =
  | { readonly status: "scheduled"; readonly schedule: SkillCastSliceSchedule }
  | { readonly status: "gap"; readonly reason: string };

export type SkillCastStageTransition =
  | { readonly kind: "init"; readonly atSeconds: number }
  | { readonly kind: "shot"; readonly atSeconds: number; readonly trigger: "attack-shot-notify" | "slice-end-fallback"; readonly pending: 1 | 2 | null }
  | { readonly kind: "pending-cleared"; readonly atSeconds: number; readonly reason: "magic-timer-zero" }
  | { readonly kind: "ended"; readonly atSeconds: number | null; readonly reason: "slice-end" | "superseded" | "clip-replaced" };

export interface SkillCastClipClock {
  readonly clip: string | null;
  readonly elapsedSeconds: number;
  readonly completed: boolean;
}

export interface SkillCastStageRunner {
  readonly transitions: readonly SkillCastStageTransition[];
  readonly ended: boolean;
  observe(clock: SkillCastClipClock | null, magicTimerNonZero: boolean): readonly SkillCastStageTransition[];
  supersede(): readonly SkillCastStageTransition[];
}

function scheduleGap(reason: string): SkillCastSliceScheduleRead {
  return { status: "gap", reason };
}

export function scheduleSkillCastSlice(clip: ActorClip, hitTimeSeconds: number): SkillCastSliceScheduleRead {
  const shots = attackShotNotifiesOf(clip.events), lastShot = shots.at(-1);
  if (lastShot === undefined) return scheduleGap(`skill-anim-attack-shot-missing:${clip.name}`);
  if (shots.some(shot => shot.notifyObject === null)) return scheduleGap(`skill-anim-attack-shot-unnamed:${clip.name}`);
  if (!(lastShot.timeSeconds > 0)) return scheduleGap(`skill-anim-attack-shot-at-clip-start:${clip.name}`);
  const tweenSeconds = skillClipTweenSeconds;
  if (!(hitTimeSeconds > tweenSeconds)) return scheduleGap(`skill-anim-hit-time-within-tween:${hitTimeSeconds}`);
  const magicSpeed = lastShot.timeSeconds / (hitTimeSeconds - tweenSeconds);
  return { status: "scheduled", schedule: { clip: clip.name, channel: 0, loop: false, durationSeconds: clip.durationSeconds, hitTimeSeconds, tweenSeconds,
    magicSpeed, lastShotName: `${lastShot.type} ${lastShot.notifyObject}`,
    attackShots: shots.map(shot => ({ notify: `${shot.type} ${shot.notifyObject}`, clipSeconds: shot.timeSeconds })),
    shotTimeSeconds: tweenSeconds + lastShot.timeSeconds / magicSpeed, aniDuesSeconds: [tweenSeconds + clip.durationSeconds / magicSpeed] } };
}

export function startSkillCastStages(schedule: SkillCastSliceSchedule, hasTarget: boolean): SkillCastStageRunner {
  const transitions: SkillCastStageTransition[] = [{ kind: "init", atSeconds: 0 }];
  let clipCursorSeconds = Number.NEGATIVE_INFINITY, finalized = false, ended = false;
  const castSecondsAtClipTime = (clipSeconds: number) => schedule.tweenSeconds + clipSeconds / schedule.magicSpeed;
  const record = (fresh: SkillCastStageTransition[], transition: SkillCastStageTransition) => {
    fresh.push(transition); transitions.push(transition);
    if (transition.kind === "ended") ended = true;
  };
  const end = (reason: "superseded" | "clip-replaced"): readonly SkillCastStageTransition[] => {
    if (ended) return [];
    const fresh: SkillCastStageTransition[] = [];
    record(fresh, { kind: "ended", atSeconds: null, reason });
    return fresh;
  };
  const pendingOfCrossedShots = (clipSeconds: number): 0 | 1 | 2 => {
    let pending: 0 | 1 | 2 = 0;
    for (const shot of schedule.attackShots) {
      if (hasTarget && shot.clipSeconds > clipCursorSeconds && shot.clipSeconds <= clipSeconds) pending = shot.notify === schedule.lastShotName ? 2 : 1;
    }
    return pending;
  };
  return {
    transitions,
    get ended() { return ended; },
    observe(clock, magicTimerNonZero) {
      if (ended) return [];
      if (clock === null || clock.clip !== schedule.clip || clock.elapsedSeconds < clipCursorSeconds) return end("clip-replaced");
      const fresh: SkillCastStageTransition[] = [], pending = pendingOfCrossedShots(clock.elapsedSeconds);
      const atSeconds = castSecondsAtClipTime(clock.elapsedSeconds);
      clipCursorSeconds = clock.elapsedSeconds;
      if (pending !== 0 && magicTimerNonZero) { record(fresh, { kind: "shot", atSeconds, trigger: "attack-shot-notify", pending }); finalized = true; }
      else if (pending !== 0) record(fresh, { kind: "pending-cleared", atSeconds, reason: "magic-timer-zero" });
      if (clock.completed) {
        if (!finalized) record(fresh, { kind: "shot", atSeconds, trigger: "slice-end-fallback", pending: null });
        record(fresh, { kind: "ended", atSeconds, reason: "slice-end" });
      }
      return fresh;
    },
    supersede: () => end("superseded"),
  };
}
