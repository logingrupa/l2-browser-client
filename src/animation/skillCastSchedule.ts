import { attackShotNotifiesInSourceOrder, attackShotNotifiesInTimeOrder } from "../assets/native/nativeClipNotifies";
import { reasonWhenEverySliceIsZeroed, type SkillAnimationSlice } from "../assets/native/skillAnimationSelection";
import type { ActorClip } from "./actorClipPlayback";

export const skillClipTweenSeconds = Math.fround(0.2);
export const skillCastStyleZeroRouteUnportedGap = "skill-cast-cast-style-0-route-unported:row+0x44";
export const skillHitTimeNegativeRefusal = "skill-cast-packet-refused:MagicSkillUse-hit-time-negative";
export const skillCastScheduleGaps = [
  skillCastStyleZeroRouteUnportedGap,
  "skill-cast-magic-type-13-without-flexible-slice-untraced:flexIndex<0",
  "skill-anim-tween-pose-blend-unported",
  "skill-cast-init-gate-unstaged:+0x6b8",
  "skill-cast-base-rate-assumed-one:+0x6b8",
  "skill-cast-hit-offset-agent-unsupplied:agent+0x74",
  "skill-cast-zeroed-slice-pose-unverified:PlayAnim-after-FindSeq-miss",
  "skill-anim-looped-slice-notify-repeats-unported",
  "skill-cast-clip-replaced-stop-or-cancel-unmapped",
  "skill-cast-magic-timer-assumed-nonzero:Q8-live-capture",
  "skill-anim-attack-shot-skip-flag-unread:+0x2e4&0x8000",
  "skill-cast-hit-offset-one-slice-unverified",
  "skill-anim-last-slice-override-key-unverified:+0x69c",
  "skill-anim-last-slice-override-table-unstaged:0x10478380",
] as const;

const untargetedCastMagicType = 11;
const fixedRateMagicType = 13;
const fixedPlayRate = 1;
const castStyleWithoutMagicInfo = 0;
const zeroHitOffsetMagicTypes: ReadonlySet<number> = new Set([3, 12]);
const zeroHitOffsetSeconds = 0;
const longestHitOffsetMagicType = 14;
const longHitOffsetMagicTypes: ReadonlySet<number> = new Set([2, 5, 8, 10]);
const defaultHitOffsetSeconds = Math.fround(0.15);
const longHitOffsetSeconds = Math.fround(0.4);
const longestHitOffsetSeconds = 2;
const firstDueShorteningSeconds = Math.fround(0.15);
const assumedBaseRate = 1;

export interface SkillCastAttackShot {
  readonly notify: string;
  readonly clipSeconds: number;
}

export interface SkillCastSlicesInput {
  readonly slices: readonly SkillAnimationSlice<ActorClip>[];
  readonly flexibleSlice: number | null;
}

export interface SkillCastScheduledSlice {
  readonly key: string;
  readonly clip: string | null;
  readonly zeroedReason: string | null;
  readonly loop: boolean;
  readonly tweenSeconds: number;
  readonly durationSeconds: number;
  readonly attackShots: readonly SkillCastAttackShot[];
}

export interface SkillCastSchedule {
  readonly channel: 0;
  readonly hitTimeSeconds: number;
  readonly hitOffsetSeconds: number | null;
  readonly tweenSeconds: number;
  readonly magicSpeed: number;
  readonly playRate: number;
  readonly flexibleSlice: number | null;
  readonly shotSlice: number;
  readonly lastShotName: string;
  readonly shotTimeSeconds: number;
  readonly aniDuesSeconds: readonly number[];
  readonly slices: readonly SkillCastScheduledSlice[];
}

export type SkillCastScheduleRead =
  | { readonly status: "scheduled"; readonly schedule: SkillCastSchedule }
  | { readonly status: "gap"; readonly reason: string };

export type SkillMagicTypeOutcome =
  | { readonly status: "resolved"; readonly magicType: number }
  | { readonly status: "refused"; readonly reason: string };

interface ShotOfSlices {
  readonly slice: number;
  readonly offsetSeconds: number;
  readonly lastShotName: string;
}

function scheduleGap(reason: string): SkillCastScheduleRead {
  return { status: "gap", reason };
}

export function skillMagicTypeOfCastStyle(castStyle: number): SkillMagicTypeOutcome {
  return castStyle === castStyleWithoutMagicInfo ? { status: "refused", reason: `skill-cast-init-refused:cast-style-0:${skillCastStyleZeroRouteUnportedGap}` }
    : { status: "resolved", magicType: castStyle };
}

export function skillCastInitRefusal(magicType: number, hasTarget: boolean): string | null {
  return magicType !== untargetedCastMagicType && !hasTarget ? "skill-cast-init-refused:target-null" : null;
}

function hitOffsetWithoutAgentOfMagicType(magicType: number): number {
  if (zeroHitOffsetMagicTypes.has(magicType)) return zeroHitOffsetSeconds;
  if (longHitOffsetMagicTypes.has(magicType)) return longHitOffsetSeconds;
  return magicType === longestHitOffsetMagicType ? longestHitOffsetSeconds : defaultHitOffsetSeconds;
}

function attackShotsOf(clip: ActorClip): readonly SkillCastAttackShot[] {
  return attackShotNotifiesInTimeOrder(clip.events).map(shot => ({ notify: `${shot.type} ${shot.notifyObject}`, clipSeconds: shot.timeSeconds }));
}

function attackShotProblem(clip: ActorClip): string | null {
  const shots = attackShotNotifiesInTimeOrder(clip.events), lastShot = attackShotNotifiesInSourceOrder(clip.events).at(-1);
  if (lastShot === undefined) return null;
  if (shots.at(-1) !== lastShot) return `skill-anim-attack-shot-source-order-differs-from-time:${clip.name}`;
  if (shots.some(shot => shot.notifyObject === null)) return `skill-anim-attack-shot-unnamed:${clip.name}`;
  return lastShot.timeSeconds > 0 ? null : `skill-anim-attack-shot-at-clip-start:${clip.name}`;
}

function playableSlice(slice: SkillAnimationSlice<ActorClip>): SkillAnimationSlice<ActorClip> {
  if (slice.status === "zeroed" || (Number.isFinite(slice.clip.durationSeconds) && slice.clip.durationSeconds > 0)) return slice;
  return { key: slice.key, status: "zeroed", reason: `skill-anim-slice-rate-not-positive:${slice.clip.name}` };
}

function scanSlicesFromLast(slices: readonly SkillAnimationSlice<ActorClip>[], flexibleSlice: number | null) {
  const durations = slices.map(() => 0);
  let shot: ShotOfSlices | null = null, shotWindowSeconds = 0;
  for (let index = slices.length - 1; index >= 0; index -= 1) {
    const slice = slices[index]!;
    if (slice.status === "zeroed" || index === flexibleSlice) continue;
    const durationSeconds = Math.fround(slice.clip.durationSeconds);
    durations[index] = durationSeconds;
    if (shot !== null) { shotWindowSeconds = Math.fround(shotWindowSeconds + durationSeconds); continue; }
    const problem = attackShotProblem(slice.clip), lastShot = attackShotNotifiesInSourceOrder(slice.clip.events).at(-1);
    if (problem !== null) return problem;
    if (lastShot === undefined) continue;
    shotWindowSeconds = Math.fround(Math.fround(lastShot.normalizedTime) * durationSeconds);
    shot = { slice: index, offsetSeconds: shotWindowSeconds, lastShotName: `${lastShot.type} ${lastShot.notifyObject}` };
  }
  if (shot === null) return `skill-anim-attack-shot-missing:${slices.flatMap(slice => slice.status === "bound" ? [slice.clip.name] : []).join(",")}`;
  return { shot, shotWindowSeconds, durations };
}

function shortensFirstDue(hitOffsetSeconds: number | null): boolean {
  return hitOffsetSeconds !== null && hitOffsetSeconds >= defaultHitOffsetSeconds;
}

export function scheduleSkillCast(input: SkillCastSlicesInput, hitTimeSeconds: number, magicType: number): SkillCastScheduleRead {
  const flexibleSlice = input.flexibleSlice;
  const hitOffsetSeconds = flexibleSlice === null ? null : hitOffsetWithoutAgentOfMagicType(magicType);
  const slices = input.slices.map(playableSlice), everySliceZeroed = reasonWhenEverySliceIsZeroed(slices);
  if (everySliceZeroed !== null) return scheduleGap(everySliceZeroed);
  const scan = scanSlicesFromLast(slices, flexibleSlice);
  if (typeof scan === "string") return scheduleGap(scan);
  const { durations } = scan;
  const hitWindowSeconds = Math.fround(hitTimeSeconds) - (hitOffsetSeconds ?? 0), dividesByMagicSpeed = magicType !== fixedRateMagicType;
  const baseRateDivisor = dividesByMagicSpeed ? assumedBaseRate : 1;
  let magicSpeed = assumedBaseRate, tweenSeconds = Math.fround(skillClipTweenSeconds / baseRateDivisor);
  if (flexibleSlice === null) {
    if (!(hitWindowSeconds > skillClipTweenSeconds)) return scheduleGap(`skill-anim-hit-time-within-tween:${hitTimeSeconds}`);
    magicSpeed = Math.fround(scan.shotWindowSeconds / (hitWindowSeconds - skillClipTweenSeconds));
    tweenSeconds = skillClipTweenSeconds;
  } else {
    const flexibleSeconds = Math.fround(hitWindowSeconds - (scan.shotWindowSeconds + skillClipTweenSeconds) / baseRateDivisor);
    if (flexibleSeconds < 0) return scheduleGap(`skill-cast-negative-residual-acceleration-unverifiable:${flexibleSeconds}`);
    durations[flexibleSlice] = flexibleSeconds;
  }
  let cursorSeconds = tweenSeconds, shotTimeSeconds = 0;
  const aniDuesSeconds: number[] = [], sliceDivisor = dividesByMagicSpeed ? magicSpeed : 1;
  durations.forEach((durationSeconds, index) => {
    if (index === scan.shot.slice) shotTimeSeconds = Math.fround(cursorSeconds + scan.shot.offsetSeconds / sliceDivisor);
    cursorSeconds = Math.fround(cursorSeconds + (index === flexibleSlice ? durationSeconds : durationSeconds / sliceDivisor));
    if (index === 0 && shortensFirstDue(hitOffsetSeconds)) {
      cursorSeconds = Math.fround(cursorSeconds - cursorSeconds / hitWindowSeconds * firstDueShorteningSeconds);
    }
    aniDuesSeconds.push(cursorSeconds);
  });
  const playRate = dividesByMagicSpeed ? magicSpeed : fixedPlayRate;
  return { status: "scheduled", schedule: { channel: 0, hitTimeSeconds, hitOffsetSeconds, tweenSeconds, magicSpeed, playRate, flexibleSlice,
    shotSlice: scan.shot.slice, lastShotName: scan.shot.lastShotName, shotTimeSeconds, aniDuesSeconds,
    slices: slices.map((slice, index) => ({ key: slice.key, clip: slice.status === "bound" ? slice.clip.name : null,
      zeroedReason: slice.status === "zeroed" ? slice.reason : null, loop: index === flexibleSlice, tweenSeconds: index === 0 ? tweenSeconds : 0,
      durationSeconds: durations[index]!, attackShots: slice.status === "bound" ? attackShotsOf(slice.clip) : [] })) } };
}
