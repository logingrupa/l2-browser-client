import { describe, expect, it } from "vitest";
import type { ActorClip } from "../../src/animation/actorClipPlayback";
import {
  scheduleSkillCast, skillCastInitRefusal, skillCastScheduleGaps, skillClipTweenSeconds, skillMagicTypeOfCastStyle, type SkillCastSchedule,
  type SkillCastSlicesInput,
} from "../../src/animation/skillCastSchedule";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { fixedRateMagicType } from "./support/skillCastMagicTypes";
import {
  servedIceBoltHitTimeMilliseconds, servedIceBoltMagicType, servedMMagicCastClips, servedMMagicIceBoltSlices,
  servedMMagicIceBoltSlicesWithEverySliceMissing,
} from "./support/servedIceBoltClipsFixture";
import {
  servedAttackShot167Record, servedPowerStrikeHitTimeMilliseconds, servedPowerStrikeMagicType, servedSpecialAttackClip,
} from "./support/servedSpecialAttackClipFixture";
import { servedSkillgrpRowOf } from "./support/servedSkillgrpFixture";
import {
  pc5SpellForceAniDuesSeconds, pc5SpellForceFlexBudgetSeconds, pc5SpellForceFlexibleSlice, pc5SpellForceShotTimeSeconds, pc5SpellForceSlices,
} from "./support/spellForceScheduleFixture";

const liveCapturePlayAnimRate = 1.0492424965;
const verifiedAniDuesSeconds = 1.6931407;
const verifiedShotTimeSeconds = 1.08;
const servedHitTimeSeconds = servedPowerStrikeHitTimeMilliseconds / 1000;
const servedIceBoltHitTimeSeconds = servedIceBoltHitTimeMilliseconds / 1000;
const verifiedIceBoltAniDuesSeconds = [1.92994344, 2.34660983, 3.87994313];
const verifiedIceBoltShotTimeSeconds = 2.84660983;
const verifiedIceBoltRate = 1;
const f32Digits = 7;

function powerStrikeSlices(clip: ActorClip = servedSpecialAttackClip()): SkillCastSlicesInput {
  return { slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip }], flexibleSlice: null };
}

function scheduledPowerStrike(hitTimeSeconds = servedHitTimeSeconds, clip = servedSpecialAttackClip()): SkillCastSchedule {
  return scheduledSkillCastOrThrow(powerStrikeSlices(clip), hitTimeSeconds, servedPowerStrikeMagicType);
}

describe("skill cast schedule of one slice", () => {
  it("derives the verified Power Strike PlayAnim from the served clip and the event hit time", () => {
    const schedule = scheduledPowerStrike();
    expect(schedule).toMatchObject({ channel: 0, hitTimeSeconds: 1.08, hitOffsetSeconds: null, flexibleSlice: null, shotSlice: 0,
      lastShotName: "AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167", tweenSeconds: 0.20000000298023224,
      slices: [{ key: "SpAtk01AnimName[1]", clip: "SpAtk01_1HS_MFighter", zeroedReason: null, loop: false, tweenSeconds: skillClipTweenSeconds }] });
    expect(Math.fround(schedule.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(schedule.playRate).toBe(schedule.magicSpeed);
    expect(Math.fround(schedule.aniDuesSeconds[0]!)).toBe(Math.fround(verifiedAniDuesSeconds));
    expect(schedule.shotTimeSeconds).toBe(Math.fround(verifiedShotTimeSeconds));
  });

  it.each([1, 2, 5, 11, 14])("applies no hitOffset to one slice of MagicType %s, so MagicSpeed and AniDues[0] match the verified Power Strike rule", magicType => {
    expect(scheduledSkillCastOrThrow(powerStrikeSlices(), servedHitTimeSeconds, magicType)).toEqual(scheduledPowerStrike());
  });

  it("names a clip without an AttackShot and a hit time inside the tween instead of scheduling", () => {
    const withoutShot = servedSpecialAttackClip([{ ...servedAttackShot167Record, type: "AnimNotify_AttackItem", object: "Fighter.AnimNotify_AttackItem136" }]);
    expect(scheduleSkillCast(powerStrikeSlices(withoutShot), servedHitTimeSeconds, servedPowerStrikeMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-missing:SpAtk01_1HS_MFighter" });
    expect(scheduleSkillCast(powerStrikeSlices(), .2, servedPowerStrikeMagicType)).toEqual({ status: "gap", reason: "skill-anim-hit-time-within-tween:0.2" });
  });

  it("names an AttackShot without a notify object and an AttackShot at clip start instead of scheduling", () => {
    const unnamed = servedSpecialAttackClip([{ ...servedAttackShot167Record, object: null }]);
    expect(scheduleSkillCast(powerStrikeSlices(unnamed), servedHitTimeSeconds, servedPowerStrikeMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-unnamed:SpAtk01_1HS_MFighter" });
    const atClipStart = servedSpecialAttackClip([{ ...servedAttackShot167Record, timeSeconds: 0, normalizedTime: 0 }]);
    expect(scheduleSkillCast(powerStrikeSlices(atClipStart), servedHitTimeSeconds, servedPowerStrikeMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-at-clip-start:SpAtk01_1HS_MFighter" });
  });

  it("names the gaps it does not port", () => {
    expect(skillCastScheduleGaps).toEqual(["skill-cast-cast-style-0-route-unported:row+0x44",
      "skill-cast-magic-type-13-without-flexible-slice-untraced:flexIndex<0", "skill-anim-tween-pose-blend-unported",
      "skill-cast-init-gate-unstaged:+0x6b8", "skill-cast-base-rate-assumed-one:+0x6b8", "skill-cast-hit-offset-agent-unsupplied:agent+0x74",
      "skill-cast-zeroed-slice-pose-unverified:PlayAnim-after-FindSeq-miss", "skill-anim-looped-slice-notify-repeats-unported",
      "skill-cast-clip-replaced-stop-or-cancel-unmapped", "skill-cast-magic-timer-assumed-nonzero:Q8-live-capture",
      "skill-anim-attack-shot-skip-flag-unread:+0x2e4&0x8000", "skill-cast-hit-offset-one-slice-unverified",
      "skill-anim-last-slice-override-key-unverified:+0x69c", "skill-anim-last-slice-override-table-unstaged:0x10478380"]);
  });

  it("plays a MagicType 13 slice without a flexible slice at PlayAnim rate 1.0 and keeps ShotTime and AniDues on the MagicSpeed divisor of the untraced flexIndex<0 path", () => {
    const powerStrike = scheduledPowerStrike(), fixedRate = scheduledSkillCastOrThrow(powerStrikeSlices(), servedHitTimeSeconds, fixedRateMagicType);
    expect(fixedRate.magicSpeed).toBe(powerStrike.magicSpeed);
    expect(fixedRate.playRate).toBe(1);
    expect(fixedRate.shotTimeSeconds).toBe(powerStrike.shotTimeSeconds);
    expect(fixedRate.aniDuesSeconds).toEqual(powerStrike.aniDuesSeconds);
    expect(skillCastScheduleGaps).toContain("skill-cast-magic-type-13-without-flexible-slice-untraced:flexIndex<0");
  });

  it("takes LastShotName from the last AttackShot in source order, the first one the reverse notify scan finds", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    expect(scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip([earlierShot, servedAttackShot167Record])).lastShotName)
      .toBe("AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167");
  });

  it("names a clip whose AttackShot source order differs from time order instead of picking the MagicSpeed shot", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    expect(scheduleSkillCast(powerStrikeSlices(servedSpecialAttackClip([servedAttackShot167Record, earlierShot])), servedHitTimeSeconds, servedPowerStrikeMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-source-order-differs-from-time:SpAtk01_1HS_MFighter" });
  });
});

describe("skill cast schedule of the f token slices", () => {
  it("pins the verified Q9 Ice Bolt fixture dues, shot and rate for hit time 3.1 from the served MMagic clips", () => {
    const schedule = scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(), servedIceBoltHitTimeSeconds, servedIceBoltMagicType);
    schedule.aniDuesSeconds.forEach((dueSeconds, index) => expect(dueSeconds).toBeCloseTo(verifiedIceBoltAniDuesSeconds[index]!, f32Digits));
    expect(schedule.aniDuesSeconds).toEqual([1.9299434423446655, 2.3466098308563232, 3.8799431324005127]);
    expect(schedule.shotTimeSeconds).toBeCloseTo(verifiedIceBoltShotTimeSeconds, f32Digits);
    expect(schedule).toMatchObject({ magicSpeed: verifiedIceBoltRate, tweenSeconds: 0.20000000298023224, hitOffsetSeconds: Math.fround(.15), shotSlice: 2,
      flexibleSlice: 1, lastShotName: "AnimNotify_AttackShot Magic.AnimNotify_AttackShot96" });
    expect(schedule.slices.map(slice => [slice.clip, slice.loop, slice.tweenSeconds])).toEqual([
      ["CastMid_MMagic", false, skillClipTweenSeconds], ["CastEnd_MMagic", true, 0], ["MagicThrow_MMagic", false, 0]]);
  });

  it("gives the flexible CastEnd slice H - (S + 0.2) / B, with S the CastMid seconds plus the MagicThrow seconds up to its AttackShot", () => {
    const schedule = scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(), servedIceBoltHitTimeSeconds, servedIceBoltMagicType);
    const [castMid, castEnd, magicThrow] = servedMMagicCastClips(), shotOffsetSeconds = Math.fround(Math.fround(0.32608696818351746) * Math.fround(magicThrow!.durationSeconds));
    const hitWindowSeconds = Math.fround(servedIceBoltHitTimeSeconds) - Math.fround(.15);
    const shotWindowSeconds = Math.fround(Math.fround(castMid!.durationSeconds) + shotOffsetSeconds);
    expect(schedule.slices[1]!.durationSeconds).toBe(Math.fround(hitWindowSeconds - (shotWindowSeconds + skillClipTweenSeconds) / verifiedIceBoltRate));
    expect(schedule.slices[1]!.durationSeconds).toBeGreaterThan(castEnd!.durationSeconds);
    expect(schedule.aniDuesSeconds[1]! - schedule.aniDuesSeconds[0]!).toBeCloseTo(schedule.slices[1]!.durationSeconds, f32Digits);
  });

  it.each([
    [1, Math.fround(.15)], [2, Math.fround(.4)], [5, Math.fround(.4)], [8, Math.fround(.4)], [10, Math.fround(.4)], [14, 2], [11, Math.fround(.15)],
  ] as const)("gives MagicType %s the verified hitOffset %s and shortens AniDues[0] by 1 - 0.15 / H", (magicType, hitOffset) => {
    const hitTimeSeconds = 6, schedule = scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(), hitTimeSeconds, magicType), hitWindowSeconds = Math.fround(hitTimeSeconds) - hitOffset;
    const unshortenedDueSeconds = Math.fround(schedule.tweenSeconds + Math.fround(servedMMagicCastClips()[0]!.durationSeconds));
    expect(schedule.hitOffsetSeconds).toBe(hitOffset);
    expect(schedule.aniDuesSeconds[0]).toBe(Math.fround(unshortenedDueSeconds - unshortenedDueSeconds / hitWindowSeconds * Math.fround(.15)));
  });

  it.each([3, 12])("gives MagicType %s without an Agent the verified hitOffset 0, so H is the whole window and AniDues[0] is not shortened", magicType => {
    const schedule = scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(), servedIceBoltHitTimeSeconds, magicType);
    const [castMid, , magicThrow] = servedMMagicCastClips(), shotOffsetSeconds = Math.fround(Math.fround(0.32608696818351746) * Math.fround(magicThrow!.durationSeconds));
    const shotWindowSeconds = Math.fround(Math.fround(castMid!.durationSeconds) + shotOffsetSeconds);
    expect(schedule.hitOffsetSeconds).toBe(0);
    expect(schedule.aniDuesSeconds[0]).toBe(Math.fround(schedule.tweenSeconds + Math.fround(castMid!.durationSeconds)));
    expect(schedule.slices[1]!.durationSeconds).toBe(Math.fround(Math.fround(servedIceBoltHitTimeSeconds) - (shotWindowSeconds + skillClipTweenSeconds) / verifiedIceBoltRate));
  });

  it("names the negative residual, whose accelerated rate is unverifiable, instead of scheduling", () => {
    const read = scheduleSkillCast(servedMMagicIceBoltSlices(), 2.5, servedIceBoltMagicType);
    expect(read.status === "gap" && read.reason).toMatch(/^skill-cast-negative-residual-acceleration-unverifiable:-0\.18/);
  });

  it("zeroes only a slice whose clip is missing, so the flexible slice absorbs its time and the shot still lands at the verified rule", () => {
    const schedule = scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(0), servedIceBoltHitTimeSeconds, servedIceBoltMagicType);
    const [, , magicThrow] = servedMMagicCastClips(), shotOffsetSeconds = Math.fround(Math.fround(0.32608696818351746) * Math.fround(magicThrow!.durationSeconds));
    const hitWindowSeconds = Math.fround(servedIceBoltHitTimeSeconds) - Math.fround(.15);
    const flexibleSeconds = Math.fround(hitWindowSeconds - (shotOffsetSeconds + skillClipTweenSeconds) / verifiedIceBoltRate);
    const firstDueSeconds = Math.fround(skillClipTweenSeconds - skillClipTweenSeconds / hitWindowSeconds * Math.fround(.15));
    expect(schedule.slices.map(slice => [slice.clip, slice.zeroedReason, slice.durationSeconds])).toEqual([
      [null, "skill-anim-clip-unlisted:CastMid_MMagic", 0], ["CastEnd_MMagic", null, flexibleSeconds], ["MagicThrow_MMagic", null, Math.fround(magicThrow!.durationSeconds)]]);
    expect(schedule.aniDuesSeconds[0]).toBe(firstDueSeconds);
    expect(schedule.shotTimeSeconds).toBe(Math.fround(Math.fround(firstDueSeconds + flexibleSeconds) + shotOffsetSeconds / verifiedIceBoltRate));
  });

  it("names the f slices without an AttackShot once the MagicThrow clip is missing and names a cast whose every slice is missing", () => {
    expect(scheduleSkillCast(servedMMagicIceBoltSlices(2), servedIceBoltHitTimeSeconds, servedIceBoltMagicType))
      .toEqual({ status: "gap", reason: "skill-anim-attack-shot-missing:CastMid_MMagic,CastEnd_MMagic" });
    expect(scheduleSkillCast(servedMMagicIceBoltSlicesWithEverySliceMissing(), servedIceBoltHitTimeSeconds, servedIceBoltMagicType)).toEqual({ status: "gap", reason: "missing:CastMidAnimName[0]" });
  });
});

describe("skill cast schedule of MagicType 13", () => {
  it("pins the verified pc5 Spell Force 427:1 replay from the served skillgrp row at the assumed base rate 1, where the type 13 divide skip is not yet observable", () => {
    const servedSpellForceRow = servedSkillgrpRowOf(427, 1);
    expect(servedSpellForceRow).toMatchObject({ cast_style: fixedRateMagicType, hit_time: 15, animation: "G" });
    const schedule = scheduledSkillCastOrThrow(pc5SpellForceSlices(), servedSpellForceRow.hit_time, servedSpellForceRow.cast_style);
    expect(schedule.shotTimeSeconds).toBe(pc5SpellForceShotTimeSeconds);
    expect(schedule.aniDuesSeconds).toEqual(pc5SpellForceAniDuesSeconds);
    expect(schedule).toMatchObject({ hitOffsetSeconds: Math.fround(.15), tweenSeconds: 0.20000000298023224, magicSpeed: 1, playRate: 1,
      flexibleSlice: pc5SpellForceFlexibleSlice, shotSlice: 2, lastShotName: "AnimNotify_AttackShot Magic.AnimNotify_AttackShot94" });
    expect(schedule.slices[pc5SpellForceFlexibleSlice]!.durationSeconds).toBeCloseTo(pc5SpellForceFlexBudgetSeconds, 5);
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
    ["Power Strike cast_style 3", 3, { status: "resolved", magicType: 3 }],
    ["Summon Friend cast_style 11", 11, { status: "resolved", magicType: 11 }],
    ["Spell Force cast_style 13", 13, { status: "resolved", magicType: 13 }],
    ["cast_style 0, whose row+0x44 receive route is not ported", 0,
      { status: "refused", reason: "skill-cast-init-refused:cast-style-0:skill-cast-cast-style-0-route-unported:row+0x44" }],
  ] as const)("gives %s the SetMagicInfo outcome", (_label, castStyle, outcome) => {
    expect(skillMagicTypeOfCastStyle(castStyle)).toEqual(outcome);
  });
});
