import { attackShotNotifiesInSourceOrder, attackShotNotifiesInTimeOrder } from "../assets/native/nativeClipNotifies";
import { reasonWhenEverySliceIsZeroed, type SkillAnimationSlice } from "../assets/native/skillAnimationSelection";
import type { ActorClip, ActorClipListing } from "./actorClipPlayback";
import { firstSliceDueShorteningSeconds, shortensFirstSliceDue, skillCastHitOffsetOf, type SkillCastHitOffsetAgent } from "./skillCastHitOffset";

export const skillClipTweenSeconds = Math.fround(0.2);
export const skillCastStyleZeroRouteUnportedGap = "skill-cast-cast-style-0-route-unported:row+0x44";
export const skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap = "skill-cast-type-0-without-agent-spawn-transient-effect-unported";
export const skillHitTimeNegativeRefusal = "skill-cast-packet-refused:MagicSkillUse-hit-time-negative";
export const skillCastSpeedRateUnservedGap = "skill-cast-speed-rate-unserved";
export const skillCastSpeedRateZeroRefusal = "skill-cast-init-refused:cast-speed-rate-0:MagicStop-next-tick";
export const skillCastScheduleGaps = [
  skillCastStyleZeroRouteUnportedGap,
  skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap,
  "skill-cast-magic-type-13-without-flexible-slice-untraced:flexIndex<0",
  "skill-cast-magic-type-13-with-flexible-slice-code-only:rate-1-unscaled-lengths",
  "skill-cast-magic-type-10-code-only:hit-offset-0.4-unmeasured",
  "skill-anim-last-slice-override-table-unserved:MobSkillAnimgrp.dat",
  "skill-cast-tween-zero-loop-slice-start-position-unported:PlayAnim-loop-tween-0-draws-normalized-0.0001:RW-17b-cast-slice-ticks",
  "clip-cue-cursor-fires-a-dropped-attack-shot-behind-a-later-kept-notify:UpdateAnimation-hit-list-0x106babd4:time-window-cursor",
  "unsorted-notify-list-refire-unported:1366-of-3759-client-clips-list-notifies-out-of-time-order:RW-17b-q5-unresolved",
  "skill-cast-slice-zero-plays-before-the-first-tick-animation-update:MagicProcess-ActiveTime-0-PlayAnim-after-UpdateAnimation:RW-17-row-6-ms-2",
  "clip-cue-at-normalized-time-0-fires:RW-7-q6-a-notify-at-exactly-time-0-never-fires:clipLoopPasses-cue-consumers",
  "loop-cue-at-or-above-normalized-time-1-counts-one-tick-late:loop-clock-wraps-the-position-before-the-pass-sum",
] as const;

const untargetedCastMagicType = 11;
const fixedRateMagicType = 13;
const fixedPlayRate = 1;
const castStyleWithoutMagicInfo = 0;
const shortestAcceleratedWindowSeconds = 0.0001;
const slicesThatShortenTheFirstDue = 2;

export interface SkillCastAttackShot {
  readonly notify: string;
  readonly clipSeconds: number;
}

export interface SkillCastSlicesInput {
  readonly slices: readonly SkillAnimationSlice<ActorClip>[];
  readonly flexibleSlice: number | null;
}

export interface SkillCastTiming {
  readonly hitTimeSeconds: number;
  readonly magicType: number;
  readonly castSpeedRate: number | null;
  readonly hitOffsetAgent: SkillCastHitOffsetAgent;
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
  readonly hitOffsetSeconds: number;
  readonly castSpeedRate: number | null;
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

interface LoopSlicePacingRule {
  readonly loopRate: number;
  readonly acceleratesNegativeLoopSlice: boolean;
}

interface SlicePacing {
  readonly magicSpeed: number;
  readonly tweenSeconds: number;
  readonly loopSliceSeconds: number;
}

function scheduleGap(reason: string): SkillCastScheduleRead {
  return { status: "gap", reason };
}

export function skillMagicTypeOfCastStyle(castStyle: number, agent: SkillCastHitOffsetAgent): SkillMagicTypeOutcome {
  if (castStyle !== castStyleWithoutMagicInfo) return { status: "resolved", magicType: castStyle };
  const unportedRoute = agent.status === "no-agent" ? skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap : skillCastStyleZeroRouteUnportedGap;
  return { status: "refused", reason: `skill-cast-init-refused:cast-style-0:${unportedRoute}` };
}

export function skillCastInitRefusal(magicType: number, hasTarget: boolean, castSpeedRate: number | null): string | null {
  if (castSpeedRate === 0) return skillCastSpeedRateZeroRefusal;
  return magicType !== untargetedCastMagicType && !hasTarget ? "skill-cast-init-refused:target-null" : null;
}

export function bindSkillAnimationSliceToListedClip(slice: SkillAnimationSlice, listing: ActorClipListing): SkillAnimationSlice<ActorClip> {
  if (slice.status === "zeroed") return slice;
  const clip = listing.clips.find(listed => listed.name === slice.clip);
  return clip ? { key: slice.key, status: "bound", clip } : { key: slice.key, status: "zeroed", reason: `skill-anim-clip-unlisted:${slice.clip}` };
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

function pacingWithoutLoopSlice(shotWindowSeconds: number, hitWindowSeconds: number, hitTimeSeconds: number): SlicePacing | string {
  if (!(hitWindowSeconds > skillClipTweenSeconds)) return `skill-anim-hit-time-within-tween:${hitTimeSeconds}`;
  return { magicSpeed: Math.fround(shotWindowSeconds / (hitWindowSeconds - skillClipTweenSeconds)), tweenSeconds: skillClipTweenSeconds,
    loopSliceSeconds: 0 };
}

function loopSlicePacingRuleOf(magicType: number, castSpeedRate: number | null): LoopSlicePacingRule | null {
  if (magicType === fixedRateMagicType) return { loopRate: fixedPlayRate, acceleratesNegativeLoopSlice: false };
  return castSpeedRate === null ? null : { loopRate: castSpeedRate, acceleratesNegativeLoopSlice: true };
}

function pacingWithLoopSlice(shotWindowSeconds: number, hitWindowSeconds: number, { loopRate, acceleratesNegativeLoopSlice }: LoopSlicePacingRule): SlicePacing {
  const tweenSeconds = Math.fround(skillClipTweenSeconds / loopRate);
  const loopSliceSeconds = Math.fround(hitWindowSeconds - (shotWindowSeconds + skillClipTweenSeconds) / loopRate);
  if (!acceleratesNegativeLoopSlice || !(loopSliceSeconds < 0)) return { magicSpeed: loopRate, tweenSeconds, loopSliceSeconds };
  const acceleratedWindowSeconds = hitWindowSeconds - skillClipTweenSeconds / loopRate;
  if (!(Math.fround(acceleratedWindowSeconds) > shortestAcceleratedWindowSeconds)) return { magicSpeed: loopRate, tweenSeconds, loopSliceSeconds };
  return { magicSpeed: Math.fround(shotWindowSeconds / acceleratedWindowSeconds), tweenSeconds, loopSliceSeconds: 0 };
}

function shortensFirstDueOfSlices(sliceCount: number, flexibleSlice: number | null, hitOffsetSeconds: number): boolean {
  return sliceCount >= slicesThatShortenTheFirstDue && flexibleSlice !== 0 && shortensFirstSliceDue(hitOffsetSeconds);
}

export function scheduleSkillCast(input: SkillCastSlicesInput, timing: SkillCastTiming): SkillCastScheduleRead {
  const { hitTimeSeconds, magicType, castSpeedRate } = timing, flexibleSlice = input.flexibleSlice;
  const hitOffset = skillCastHitOffsetOf(magicType, timing.hitOffsetAgent);
  if (hitOffset.status === "gap") return scheduleGap(hitOffset.reason);
  const loopSlicePacingRule = flexibleSlice === null ? null : loopSlicePacingRuleOf(magicType, castSpeedRate);
  if (flexibleSlice !== null && loopSlicePacingRule === null) return scheduleGap(skillCastSpeedRateUnservedGap);
  const { hitOffsetSeconds } = hitOffset;
  const slices = input.slices.map(playableSlice), everySliceZeroed = reasonWhenEverySliceIsZeroed(slices);
  if (everySliceZeroed !== null) return scheduleGap(everySliceZeroed);
  const scan = scanSlicesFromLast(slices, flexibleSlice);
  if (typeof scan === "string") return scheduleGap(scan);
  const { durations } = scan, hitWindowSeconds = Math.fround(hitTimeSeconds) - hitOffsetSeconds;
  const pacing = loopSlicePacingRule === null ? pacingWithoutLoopSlice(scan.shotWindowSeconds, hitWindowSeconds, hitTimeSeconds)
    : pacingWithLoopSlice(scan.shotWindowSeconds, hitWindowSeconds, loopSlicePacingRule);
  if (typeof pacing === "string") return scheduleGap(pacing);
  if (flexibleSlice !== null) durations[flexibleSlice] = pacing.loopSliceSeconds;
  const { magicSpeed, tweenSeconds } = pacing, shortensFirstDue = shortensFirstDueOfSlices(slices.length, flexibleSlice, hitOffsetSeconds);
  const aniDuesSeconds: number[] = [];
  let cursorSeconds = tweenSeconds, shotTimeSeconds = 0;
  durations.forEach((durationSeconds, index) => {
    if (index === scan.shot.slice) shotTimeSeconds = Math.fround(cursorSeconds + scan.shot.offsetSeconds / magicSpeed);
    cursorSeconds = Math.fround(cursorSeconds + (index === flexibleSlice ? durationSeconds : durationSeconds / magicSpeed));
    if (index === 0 && shortensFirstDue) cursorSeconds = Math.fround(cursorSeconds - cursorSeconds / hitWindowSeconds * firstSliceDueShorteningSeconds);
    aniDuesSeconds.push(cursorSeconds);
  });
  const playRate = magicType === fixedRateMagicType ? fixedPlayRate : magicSpeed;
  return { status: "scheduled", schedule: { channel: 0, hitTimeSeconds, hitOffsetSeconds, castSpeedRate, tweenSeconds, magicSpeed, playRate, flexibleSlice,
    shotSlice: scan.shot.slice, lastShotName: scan.shot.lastShotName, shotTimeSeconds, aniDuesSeconds,
    slices: slices.map((slice, index) => ({ key: slice.key, clip: slice.status === "bound" ? slice.clip.name : null,
      zeroedReason: slice.status === "zeroed" ? slice.reason : null, loop: index === flexibleSlice, tweenSeconds: index === 0 ? tweenSeconds : 0,
      durationSeconds: durations[index]!, attackShots: slice.status === "bound" ? attackShotsOf(slice.clip) : [] })) } };
}
