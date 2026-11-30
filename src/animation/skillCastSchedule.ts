import { attackShotNotifiesInSourceOrder, attackShotNotifiesInTimeOrder } from "../assets/native/nativeClipNotifies";
import type { ActorClip, ActorClipClock } from "./actorClipPlayback";

export const skillClipTweenSeconds = Math.fround(0.2);
export const skillCasterPawnFlagUnstagedGap = "skill-cast-caster-pawn-flag-unstaged:+0x694&4";
export const skillHitTimeNegativeRefusal = "skill-cast-packet-refused:MagicSkillUse-hit-time-negative";
export const skillCastScheduleGaps = [
  skillCasterPawnFlagUnstagedGap,
  "skill-anim-tween-pose-blend-unported",
  "skill-cast-init-gate-unstaged:+0x6b8",
  "skill-cast-zeroed-slice-unported:FindSeq-miss-or-rate-not-positive",
  "skill-cast-clip-replaced-stop-or-cancel-unmapped",
  "skill-cast-magic-timer-assumed-nonzero:Q8-live-capture",
  "skill-anim-attack-shot-skip-flag-unread:+0x2e4&0x8000",
] as const;

const untargetedCastMagicType = 11;
const fixedRateMagicType = 13;
const fixedPlayRate = 1;
const castStyleWithoutMagicInfo = 0;
const flaggedSingleSliceMagicType = 5;
const flaggedSingleSliceCount = 1;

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
  readonly playRate: number;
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
  | { readonly kind: "shot"; readonly atSeconds: number; readonly clipSeconds: number; readonly pending: 1 | 2 }
  | { readonly kind: "ended"; readonly atSeconds: number; readonly reason: "slice-end"; readonly effectEntries: "released-to-lifespan-or-auto-destroy" }
  | { readonly kind: "ended"; readonly atSeconds: null; readonly reason: "clip-replaced"; readonly effectEntries: "stop-or-cancel-unmapped" };

export type SkillMagicTypeOutcome =
  | { readonly status: "resolved"; readonly magicType: number }
  | { readonly status: "refused"; readonly reason: string };

export interface SkillCastStageRunner {
  readonly transitions: readonly SkillCastStageTransition[];
  readonly ended: boolean;
  observe(clock: ActorClipClock | null): readonly SkillCastStageTransition[];
}

function scheduleGap(reason: string): SkillCastSliceScheduleRead {
  return { status: "gap", reason };
}

export function skillMagicTypeOfCastStyle(castStyle: number, casterPawnFlagged: boolean | null, sliceCount: number): SkillMagicTypeOutcome {
  if (castStyle !== castStyleWithoutMagicInfo) return { status: "resolved", magicType: castStyle };
  if (casterPawnFlagged === null) return { status: "refused", reason: `skill-cast-init-refused:cast-style-0:${skillCasterPawnFlagUnstagedGap}` };
  if (casterPawnFlagged && sliceCount === flaggedSingleSliceCount) return { status: "resolved", magicType: flaggedSingleSliceMagicType };
  return { status: "refused", reason: "skill-cast-init-refused:cast-style-0:set-skill-type-failed" };
}

export function skillCastInitRefusal(magicType: number, hasTarget: boolean): string | null {
  return magicType !== untargetedCastMagicType && !hasTarget ? "skill-cast-init-refused:target-null" : null;
}

export function scheduleSkillCastSlice(clip: ActorClip, hitTimeSeconds: number, magicType: number): SkillCastSliceScheduleRead {
  const shots = attackShotNotifiesInTimeOrder(clip.events), lastShot = attackShotNotifiesInSourceOrder(clip.events).at(-1);
  if (lastShot === undefined) return scheduleGap(`skill-anim-attack-shot-missing:${clip.name}`);
  if (shots.at(-1) !== lastShot) return scheduleGap(`skill-anim-attack-shot-source-order-differs-from-time:${clip.name}`);
  if (shots.some(shot => shot.notifyObject === null)) return scheduleGap(`skill-anim-attack-shot-unnamed:${clip.name}`);
  if (!(lastShot.timeSeconds > 0)) return scheduleGap(`skill-anim-attack-shot-at-clip-start:${clip.name}`);
  const tweenSeconds = skillClipTweenSeconds;
  if (!(hitTimeSeconds > tweenSeconds)) return scheduleGap(`skill-anim-hit-time-within-tween:${hitTimeSeconds}`);
  const magicSpeed = lastShot.timeSeconds / (hitTimeSeconds - tweenSeconds), playRate = magicType === fixedRateMagicType ? fixedPlayRate : magicSpeed;
  return { status: "scheduled", schedule: { clip: clip.name, channel: 0, loop: false, durationSeconds: clip.durationSeconds, hitTimeSeconds, tweenSeconds,
    magicSpeed, playRate, lastShotName: `${lastShot.type} ${lastShot.notifyObject}`,
    attackShots: shots.map(shot => ({ notify: `${shot.type} ${shot.notifyObject}`, clipSeconds: shot.timeSeconds })),
    shotTimeSeconds: tweenSeconds + lastShot.timeSeconds / playRate, aniDuesSeconds: [tweenSeconds + clip.durationSeconds / playRate] } };
}

export function startSkillCastStages(schedule: SkillCastSliceSchedule, hasTarget: boolean): SkillCastStageRunner {
  const transitions: SkillCastStageTransition[] = [{ kind: "init", atSeconds: 0 }];
  let clipCursorSeconds = Number.NEGATIVE_INFINITY, ended = false;
  const castSecondsAtClipTime = (clipSeconds: number) => schedule.tweenSeconds + clipSeconds / schedule.playRate;
  const record = (fresh: SkillCastStageTransition[], transition: SkillCastStageTransition) => {
    fresh.push(transition); transitions.push(transition);
    if (transition.kind === "ended") ended = true;
  };
  const pendingOfFirstCrossedShot = (clipSeconds: number): 0 | 1 | 2 => {
    const firstCrossedShot = hasTarget ? schedule.attackShots.find(shot => shot.clipSeconds > clipCursorSeconds && shot.clipSeconds <= clipSeconds) : undefined;
    if (firstCrossedShot === undefined) return 0;
    return firstCrossedShot.notify === schedule.lastShotName ? 2 : 1;
  };
  return {
    transitions,
    get ended() { return ended; },
    observe(clock) {
      if (ended) return [];
      const fresh: SkillCastStageTransition[] = [];
      if (clock === null || clock.clip !== schedule.clip || clock.elapsedSeconds < clipCursorSeconds) {
        record(fresh, { kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" });
        return fresh;
      }
      const clipSeconds = clock.elapsedSeconds, pending = pendingOfFirstCrossedShot(clipSeconds), atSeconds = castSecondsAtClipTime(clipSeconds);
      clipCursorSeconds = clipSeconds;
      if (pending !== 0) record(fresh, { kind: "shot", atSeconds, clipSeconds, pending });
      if (clock.completed) record(fresh, { kind: "ended", atSeconds, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
      return fresh;
    },
  };
}
