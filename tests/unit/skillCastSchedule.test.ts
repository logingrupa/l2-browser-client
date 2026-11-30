import { describe, expect, it } from "vitest";
import type { ActorClipClock } from "../../src/animation/actorClipPlayback";
import {
  scheduleSkillCastSlice, skillCastInitRefusal, skillCastScheduleGaps, skillClipTweenSeconds, skillMagicTypeOfCastStyle, startSkillCastStages,
  type SkillCastSliceSchedule, type SkillCastStageTransition,
} from "../../src/animation/skillCastSchedule";
import { servedAttackShot167Record, servedPowerStrikeHitTimeMilliseconds, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { servedPowerStrikeRow } from "./support/servedSkillgrpFixture";

const liveCapturePlayAnimRate = 1.0492424965;
const verifiedAniDuesSeconds = 1.6931407;
const verifiedShotTimeSeconds = 1.08;
const frameSeconds = 1 / 60;
const servedHitTimeSeconds = servedPowerStrikeHitTimeMilliseconds / 1000;
const servedPowerStrikeMagicType = servedPowerStrikeRow.cast_style;
const fixedRateMagicType = 13;

function scheduledPowerStrike(hitTimeSeconds = servedHitTimeSeconds, clip = servedSpecialAttackClip(), magicType = servedPowerStrikeMagicType): SkillCastSliceSchedule {
  const read = scheduleSkillCastSlice(clip, hitTimeSeconds, magicType);
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}

function pacedClockAt(schedule: SkillCastSliceSchedule, castSeconds: number): ActorClipClock {
  const elapsedSeconds = Math.min(schedule.durationSeconds, Math.max(0, castSeconds - schedule.tweenSeconds) * schedule.playRate);
  return { clip: schedule.clip, elapsedSeconds, completed: elapsedSeconds >= schedule.durationSeconds };
}

function runFrames(schedule: SkillCastSliceSchedule, hasTarget: boolean, stepSeconds = frameSeconds) {
  const runner = startSkillCastStages(schedule, hasTarget), frames: { clock: ActorClipClock; fresh: readonly SkillCastStageTransition[] }[] = [];
  for (let frame = 1; !runner.ended && frame < 600; frame += 1) {
    const clock = pacedClockAt(schedule, frame * stepSeconds);
    frames.push({ clock, fresh: runner.observe(clock) });
  }
  return { runner, frames };
}

describe("skill cast slice schedule", () => {
  it("derives the verified Power Strike PlayAnim from the served clip and the event hit time", () => {
    const schedule = scheduledPowerStrike();
    expect(schedule).toMatchObject({ clip: "SpAtk01_1HS_MFighter", channel: 0, loop: false, hitTimeSeconds: 1.08,
      lastShotName: "AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167", tweenSeconds: 0.20000000298023224 });
    expect(Math.fround(schedule.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(schedule.playRate).toBe(schedule.magicSpeed);
    expect(Math.fround(schedule.aniDuesSeconds[0])).toBe(Math.fround(verifiedAniDuesSeconds));
    expect(schedule.shotTimeSeconds).toBeCloseTo(verifiedShotTimeSeconds, 9);
    expect(schedule.tweenSeconds).toBe(skillClipTweenSeconds);
  });

  it("names a clip without an AttackShot and a hit time inside the tween instead of scheduling", () => {
    const withoutShot = servedSpecialAttackClip([{ ...servedAttackShot167Record, type: "AnimNotify_AttackItem", object: "Fighter.AnimNotify_AttackItem136" }]);
    expect(scheduleSkillCastSlice(withoutShot, servedHitTimeSeconds, servedPowerStrikeMagicType)).toEqual({ status: "gap", reason: "skill-anim-attack-shot-missing:SpAtk01_1HS_MFighter" });
    expect(scheduleSkillCastSlice(servedSpecialAttackClip(), .2, servedPowerStrikeMagicType)).toEqual({ status: "gap", reason: "skill-anim-hit-time-within-tween:0.2" });
  });

  it("names an AttackShot without a notify object and an AttackShot at clip start instead of scheduling", () => {
    const unnamed = servedSpecialAttackClip([{ ...servedAttackShot167Record, object: null }]);
    expect(scheduleSkillCastSlice(unnamed, servedHitTimeSeconds, servedPowerStrikeMagicType)).toEqual({ status: "gap", reason: "skill-anim-attack-shot-unnamed:SpAtk01_1HS_MFighter" });
    const atClipStart = servedSpecialAttackClip([{ ...servedAttackShot167Record, timeSeconds: 0, normalizedTime: 0 }]);
    expect(scheduleSkillCastSlice(atClipStart, servedHitTimeSeconds, servedPowerStrikeMagicType)).toEqual({ status: "gap", reason: "skill-anim-attack-shot-at-clip-start:SpAtk01_1HS_MFighter" });
  });

  it("names the caster pawn flag, MagicTimer, AttackShot skip flag, +0x6b8 init gate, zeroed slice and replaced clip end it does not port", () => {
    expect(skillCastScheduleGaps).toEqual(["skill-cast-caster-pawn-flag-unstaged:+0x694&4", "skill-anim-tween-pose-blend-unported", "skill-cast-init-gate-unstaged:+0x6b8",
      "skill-cast-zeroed-slice-unported:FindSeq-miss-or-rate-not-positive", "skill-cast-clip-replaced-stop-or-cancel-unmapped",
      "skill-cast-magic-timer-assumed-nonzero:Q8-live-capture", "skill-anim-attack-shot-skip-flag-unread:+0x2e4&0x8000"]);
  });

  it("plays a MagicType 13 clip at rate 1.0 and times its shot and AniDues on that rate, keeping MagicSpeed as computed", () => {
    const powerStrike = scheduledPowerStrike(), fixedRate = scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip(), fixedRateMagicType);
    expect(fixedRate.magicSpeed).toBe(powerStrike.magicSpeed);
    expect(fixedRate.playRate).toBe(1);
    expect(fixedRate.shotTimeSeconds).toBe(skillClipTweenSeconds + servedAttackShot167Record.timeSeconds);
    expect(fixedRate.aniDuesSeconds).toEqual([skillClipTweenSeconds + fixedRate.durationSeconds]);
    const { runner } = runFrames(fixedRate, true);
    expect(runner.transitions.at(-1)).toEqual({ kind: "ended", atSeconds: fixedRate.aniDuesSeconds[0], reason: "slice-end",
      effectEntries: "released-to-lifespan-or-auto-destroy" });
  });

  it("takes LastShotName from the last AttackShot in source order, the first one the reverse notify scan finds", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    expect(scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip([earlierShot, servedAttackShot167Record])).lastShotName)
      .toBe("AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167");
  });

  it("names a clip whose AttackShot source order differs from time order instead of picking the MagicSpeed shot", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    expect(scheduleSkillCastSlice(servedSpecialAttackClip([servedAttackShot167Record, earlierShot]), servedHitTimeSeconds, servedPowerStrikeMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-source-order-differs-from-time:SpAtk01_1HS_MFighter" });
  });
});

describe("skill cast InitSkillProcess gate", () => {
  it.each([
    ["an untargeted Power Strike", 3, false, "skill-cast-init-refused:target-null"],
    ["an untargeted MagicType 5 cast", 5, false, "skill-cast-init-refused:target-null"],
    ["an untargeted cast", 11, false, null],
    ["a targeted Power Strike", 3, true, null],
  ] as const)("gives %s of MagicType %s with target %s the refusal %s", (_label, magicType, hasTarget, refusal) => {
    expect(skillCastInitRefusal(magicType, hasTarget)).toBe(refusal);
  });
});

describe("skill cast MagicType from the skillgrp cast_style", () => {
  it.each([
    ["Power Strike cast_style 3", 3, null, 1, { status: "resolved", magicType: 3 }],
    ["Summon Friend cast_style 11", 11, null, 1, { status: "resolved", magicType: 11 }],
    ["Spell Force cast_style 13", 13, false, 2, { status: "resolved", magicType: 13 }],
    ["cast_style 0 with the caster pawn flag unstaged", 0, null, 1,
      { status: "refused", reason: "skill-cast-init-refused:cast-style-0:skill-cast-caster-pawn-flag-unstaged:+0x694&4" }],
    ["cast_style 0 on a flagged single slice caster", 0, true, 1, { status: "resolved", magicType: 5 }],
    ["cast_style 0 on a flagged two slice caster", 0, true, 2, { status: "refused", reason: "skill-cast-init-refused:cast-style-0:set-skill-type-failed" }],
    ["cast_style 0 on an unflagged caster", 0, false, 1, { status: "refused", reason: "skill-cast-init-refused:cast-style-0:set-skill-type-failed" }],
  ] as const)("gives %s the SetMagicInfo or SetSkillType outcome", (_label, castStyle, casterPawnFlagged, sliceCount, outcome) => {
    expect(skillMagicTypeOfCastStyle(castStyle, casterPawnFlagged, sliceCount)).toEqual(outcome);
  });
});

describe("skill cast stage runner", () => {
  it("runs init at cast start and Finalize in the same frame as the AttackShot notify, then ends at AniDues", () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds;
    const { runner, frames } = runFrames(schedule, true);
    let previousClipSeconds = Number.NEGATIVE_INFINITY;
    for (const { clock, fresh } of frames) {
      const notifyCrossed = previousClipSeconds < notifySeconds && notifySeconds <= clock.elapsedSeconds;
      expect(fresh.filter(transition => transition.kind === "shot")).toHaveLength(notifyCrossed ? 1 : 0);
      previousClipSeconds = clock.elapsedSeconds;
    }
    const [init, shot, ended] = runner.transitions;
    expect(init).toEqual({ kind: "init", atSeconds: 0 });
    expect(shot).toMatchObject({ kind: "shot", pending: 2 });
    const shotClipSeconds = shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN;
    expect(shotClipSeconds).toBeGreaterThanOrEqual(notifySeconds);
    expect(shotClipSeconds).toBeLessThan(notifySeconds + frameSeconds * schedule.magicSpeed);
    expect(shot!.atSeconds).toBeGreaterThanOrEqual(schedule.shotTimeSeconds - 1e-9);
    expect(shot!.atSeconds).toBeLessThan(schedule.shotTimeSeconds + frameSeconds);
    expect(ended).toEqual({ kind: "ended", atSeconds: schedule.aniDuesSeconds[0], reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
    expect(runner.transitions).toHaveLength(3);
  });

  it("sets no pending shot without a target and runs no slice end fallback Finalize, since the AttackShot set LastShotName", () => {
    const schedule = scheduledPowerStrike(), { runner } = runFrames(schedule, false);
    expect(runner.transitions).toEqual([{ kind: "init", atSeconds: 0 },
      { kind: "ended", atSeconds: schedule.aniDuesSeconds[0], reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" }]);
  });

  it("finalizes every crossed AttackShot, with pending 1 for an earlier shot and 2 for the last shot name", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    const { runner } = runFrames(scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip([earlierShot, servedAttackShot167Record])), true);
    expect(runner.transitions.filter(transition => transition.kind === "shot").map(transition => transition.kind === "shot" && transition.pending)).toEqual([1, 2]);
  });

  it("keeps only the first AttackShot crossed in one frame", () => {
    const nearShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotNear", timeSeconds: .9, normalizedTime: .9 / (47 / 30) };
    const schedule = scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip([nearShot, servedAttackShot167Record]));
    const { runner } = runFrames(schedule, true, .1);
    expect(runner.transitions.filter(transition => transition.kind === "shot").map(transition => transition.kind === "shot" && transition.pending)).toEqual([1]);
  });

  it("ends a cast whose clip was replaced or cut short once and fires nothing after it", () => {
    const schedule = scheduledPowerStrike(), replaced = startSkillCastStages(schedule, true);
    expect(replaced.observe({ clip: "Wait_1HS_MFighter", elapsedSeconds: 0, completed: false }))
      .toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" }]);
    expect(replaced.observe(pacedClockAt(schedule, 1.5))).toEqual([]);
    const cutShort = startSkillCastStages(schedule, true);
    expect(cutShort.observe(null)).toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" }]);
    expect(cutShort.ended).toBe(true);
  });
});
