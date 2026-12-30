import { describe, expect, it } from "vitest";
import {
  scheduleSkillCast, skillCastInitRefusal, skillCastScheduleGaps, skillCastSpeedRateUnservedGap, skillCastSpeedRateZeroRefusal, type SkillCastSchedule,
} from "../../src/animation/skillCastSchedule";
import { skillCastAgentFlyingTimeUnservedGap, skillCastHitOffsetOf, type SkillCastHitOffsetAgent } from "../../src/animation/skillCastHitOffset";
import { rw7CastTimingCases, rw7CastTimingCasesSource, type Rw7CastTimingCase, type Rw7CastTimingCaseRow } from "./support/rw7CastTimingCases";
import { servedMFighterSlicesOf } from "./support/servedMFighterCastClipsFixture";

const f32Digits = 6;

function hitOffsetAgentOf(row: Rw7CastTimingCase): SkillCastHitOffsetAgent {
  return row.agent === null ? { status: "no-agent" } : { status: "flying-time", flyingTimeSeconds: row.agent.flyingTimeSeconds };
}

function scheduleOfCase(row: Rw7CastTimingCase, castSpeedRate: number | null = row.castSpeedRate): SkillCastSchedule {
  const read = scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice),
    { hitTimeSeconds: row.hitTimeSeconds, magicType: row.magicType, castSpeedRate, hitOffsetAgent: hitOffsetAgentOf(row) });
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}

function expectCaseTiming(schedule: SkillCastSchedule, row: Rw7CastTimingCase) {
  expect(schedule.hitOffsetSeconds).toBeCloseTo(row.hitOffsetSeconds, f32Digits);
  expect(schedule.playRate).toBeCloseTo(row.rate, f32Digits);
  expect(schedule.tweenSeconds).toBeCloseTo(row.tweenSeconds, f32Digits);
  expect(schedule.shotTimeSeconds).toBeCloseTo(row.shotDueSeconds, f32Digits);
  expect(schedule.aniDuesSeconds).toHaveLength(row.duesSeconds.length);
  schedule.aniDuesSeconds.forEach((dueSeconds, index) => expect(dueSeconds).toBeCloseTo(row.duesSeconds[index]!, f32Digits));
  expect(schedule.slices.map(slice => slice.tweenSeconds)).toEqual(schedule.slices.map((_slice, index) => index === 0 ? schedule.tweenSeconds : 0));
}

describe(`skill cast schedule of the RW-7 cases (${rw7CastTimingCasesSource})`, () => {
  it.each([
    "type 1, one slice", "type 2, one slice", "type 11, one slice", "type 14, one slice", "type 3, one slice", "row 5110, type 14", "swap in one slice",
  ] satisfies Rw7CastTimingCaseRow[])("fits the AttackShot of one slice on hit - off at tween 0.2 for case row %s (q4)", rowName => {
    expectCaseTiming(scheduleOfCase(rw7CastTimingCases[rowName]), rw7CastTimingCases[rowName]);
  });

  it("gives one slice the same plan at cast speed 2 as at 1, case row type 1, one slice, cast speed 2 (q2)", () => {
    const row = rw7CastTimingCases["type 1, one slice, cast speed 2"];
    expectCaseTiming(scheduleOfCase(row), row);
    expect(scheduleOfCase(row)).toEqual({ ...scheduleOfCase(rw7CastTimingCases["type 1, one slice"]), castSpeedRate: 2 });
  });

  it.each([
    "row 1177, hit 4000, cast speed 1.0", "row 1177, hit 4000, cast speed 2.0", "swap in slice 0 of 3",
  ] satisfies Rw7CastTimingCaseRow[])("plays every slice at rate B with tween 0.2 / B, the loop slice taking the rest and the first due shortened, case row %s (q2)", rowName => {
    const row = rw7CastTimingCases[rowName], schedule = scheduleOfCase(row);
    expectCaseTiming(schedule, row);
    expect(schedule.magicSpeed).toBe(Math.fround(row.castSpeedRate));
  });

  it.each([
    "row 1177, hit 4000, cast speed 0.5", "row 1177, hit 1500, cast speed 1.0", "row 1177, hit 1500, cast speed 2.0",
  ] satisfies Rw7CastTimingCaseRow[])("zeroes a negative loop slice and speeds every clip to L / (hit - off - 0.2 / B), case row %s (q2)", rowName => {
    const row = rw7CastTimingCases[rowName], schedule = scheduleOfCase(row);
    expectCaseTiming(schedule, row);
    expect(schedule.slices[row.loopSlice!]!.durationSeconds).toBe(0);
    expect(schedule.aniDuesSeconds[1]).toBe(schedule.aniDuesSeconds[0]);
  });

  it.each([
    "row 345, type 7 with agent 0.4", "row 5073, type 2 with agent", "row 3167, type 2 with agent 0", "row 1403, type 11",
  ] satisfies Rw7CastTimingCaseRow[])("takes the agent FlyingTime as the offset when at least 0.15 and 0.15 below it, never the MagicType table, case row %s (q9)", rowName => {
    expectCaseTiming(scheduleOfCase(rw7CastTimingCases[rowName]), rw7CastTimingCases[rowName]);
  });

  it.each(["type 3, one slice", "swap in one slice"] satisfies Rw7CastTimingCaseRow[])(
    "gives MagicType 3 off 0 from an agent FlyingTime 0 below 0.15, the off of case row %s (q9)", rowName => {
      const row = rw7CastTimingCases[rowName], agentWithoutFlyingTime: SkillCastHitOffsetAgent = { status: "flying-time", flyingTimeSeconds: 0 };
      expect(skillCastHitOffsetOf(row.magicType, agentWithoutFlyingTime)).toEqual({ status: "resolved", hitOffsetSeconds: row.hitOffsetSeconds });
    });

  it("keeps an agent FlyingTime of at least 0.15 on MagicType 3, as the q9 pseudocode reads the agent before the type, case row row 345, type 7 with agent 0.4", () => {
    const { agent } = rw7CastTimingCases["row 345, type 7 with agent 0.4"], zeroTableMagicType = rw7CastTimingCases["type 3, one slice"].magicType;
    expect(skillCastHitOffsetOf(zeroTableMagicType, { status: "flying-time", flyingTimeSeconds: agent.flyingTimeSeconds }))
      .toEqual({ status: "resolved", hitOffsetSeconds: agent.flyingTimeSeconds });
  });

  it.each([
    "row 345, type 7 with agent 0.4", "row 5073, type 2 with agent", "row 3167, type 2 with agent 0", "row 1403, type 11",
  ] satisfies Rw7CastTimingCaseRow[])("names the unserved agent FlyingTime instead of reading the MagicType table, case row %s (q9)", rowName => {
    const row = rw7CastTimingCases[rowName];
    expect(scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice), { hitTimeSeconds: row.hitTimeSeconds, magicType: row.magicType,
      castSpeedRate: row.castSpeedRate, hitOffsetAgent: { status: "unserved", agent: row.agent.name } }))
      .toEqual({ status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${row.agent.name}` });
  });

  it("does not shorten the first due when slice 0 is the loop slice, so the shot lands on hit - off as in case row npc 16013, skill 5197 (q2, q8)", () => {
    const npcCastSpeedRate = 0.759759783744812, npcRowShotDueSeconds = 2.3500001430511475, npcRowHitTimeSeconds = 2.5, npcRowMagicType = 1;
    const read = scheduleSkillCast({ flexibleSlice: 0, slices: [{ key: "slice[0]", status: "zeroed", reason: "skill-anim-clip-unlisted:None" },
      ...servedMFighterSlicesOf(["SpAtk01_1HS_MFighter"], null).slices] },
    { hitTimeSeconds: npcRowHitTimeSeconds, magicType: npcRowMagicType, castSpeedRate: npcCastSpeedRate, hitOffsetAgent: { status: "no-agent" } });
    expect(read.status === "scheduled" && read.schedule.shotTimeSeconds).toBeCloseTo(npcRowShotDueSeconds, f32Digits);
    expect(read.status === "scheduled" && read.schedule.aniDuesSeconds[0]).toBe(read.status === "scheduled"
      && Math.fround(read.schedule.tweenSeconds + read.schedule.slices[0]!.durationSeconds));
  });

  it("names the unserved B instead of scheduling a loop slice cast, case row row 1177, hit 4000, cast speed 1.0 (q2)", () => {
    const row = rw7CastTimingCases["row 1177, hit 4000, cast speed 1.0"];
    expect(scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice), { hitTimeSeconds: row.hitTimeSeconds, magicType: row.magicType,
      castSpeedRate: null, hitOffsetAgent: hitOffsetAgentOf(row) })).toEqual({ status: "gap", reason: skillCastSpeedRateUnservedGap });
  });

  it("schedules a cast without a loop slice the same without a served B, case row type 1, one slice (q2)", () => {
    const row = rw7CastTimingCases["type 1, one slice"];
    expect(scheduleOfCase(row, null)).toEqual({ ...scheduleOfCase(row), castSpeedRate: null });
  });

  it("plays a MagicType 13 loop slice cast at rate 1 with unscaled lengths and no acceleration, without B, and names the code-only branch (q2)", () => {
    const row = rw7CastTimingCases["row 1177, hit 1500, cast speed 1.0"], fixedRateMagicType = 13;
    const read = scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice),
      { hitTimeSeconds: row.hitTimeSeconds, magicType: fixedRateMagicType, castSpeedRate: null, hitOffsetAgent: { status: "no-agent" } });
    expect(read).toMatchObject({ status: "scheduled", schedule: { magicSpeed: 1, playRate: 1, tweenSeconds: Math.fround(.2) } });
    expect(read.status === "scheduled" && read.schedule.slices[row.loopSlice!]!.durationSeconds).toBeLessThan(0);
    expect(skillCastScheduleGaps).toContain("skill-cast-magic-type-13-with-flexible-slice-code-only:rate-1-unscaled-lengths");
  });

  it("keeps the negative loop slice and rate B when hit - off - 0.2 / B is not above 0.0001 (q2 pseudocode)", () => {
    const row = rw7CastTimingCases["row 1177, hit 1500, cast speed 1.0"];
    const read = scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice),
      { hitTimeSeconds: 0.6, magicType: row.magicType, castSpeedRate: 1, hitOffsetAgent: { status: "no-agent" } });
    expect(read.status).toBe("scheduled");
    if (read.status !== "scheduled") return;
    expect(read.schedule.playRate).toBe(1);
    expect(read.schedule.slices[1]!.durationSeconds).toBeLessThan(0);
  });

  it("refuses InitSkillProcess at B = 0 before the target check, so no clip, effect or shot starts (q3)", () => {
    expect(skillCastInitRefusal(2, true, 0)).toBe(skillCastSpeedRateZeroRefusal);
    expect(skillCastInitRefusal(2, false, 0)).toBe(skillCastSpeedRateZeroRefusal);
    expect(skillCastInitRefusal(2, true, null)).toBeNull();
  });
});
