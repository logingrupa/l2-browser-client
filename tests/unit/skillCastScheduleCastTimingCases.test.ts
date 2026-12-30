import { describe, expect, it } from "vitest";
import { scheduleSkillCast, skillCastInitRefusal, skillCastSpeedRateZeroRefusal, type SkillCastSchedule } from "../../src/animation/skillCastSchedule";
import type { SkillCastHitOffsetAgent } from "../../src/animation/skillCastHitOffset";
import { rw7CastTimingCases, rw7CastTimingCasesSource, type Rw7CastTimingCase, type Rw7CastTimingCaseRow } from "./support/rw7CastTimingCases";
import { servedMFighterSlicesOf } from "./support/servedMFighterCastClipsFixture";

const f32Digits = 6;

function hitOffsetAgentOf(row: Rw7CastTimingCase): SkillCastHitOffsetAgent {
  return row.agentFlyingTimeSeconds === null ? { status: "no-agent" } : { status: "agent", flyingTimeSeconds: row.agentFlyingTimeSeconds };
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
    "row 1177, hit 4000, cast speed 1.0", "row 1177, hit 4000, cast speed 2.0", "row 3167, type 2 with agent 0", "row 1403, type 11", "swap in slice 0 of 3",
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
    ["row 345, type 7 with agent 0.4", Math.fround(.4)], ["row 5073, type 2 with agent", Math.fround(.4)], ["row 3167, type 2 with agent 0", Math.fround(.15)],
    ["row 1403, type 11", Math.fround(.15)],
  ] satisfies [Rw7CastTimingCaseRow, number][])("takes the hit offset from the agent FlyingTime before the MagicType table, case row %s (q9)", (rowName, hitOffsetSeconds) => {
    const row = rw7CastTimingCases[rowName], schedule = scheduleOfCase(row);
    expect(schedule.hitOffsetSeconds).toBe(hitOffsetSeconds);
    expectCaseTiming(schedule, row);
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

  it("reads a FlyingTime below 0.15 as 0 for MagicType 3 with an agent (q9 pseudocode)", () => {
    const row = rw7CastTimingCases["type 3, one slice"];
    const read = scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice),
      { hitTimeSeconds: row.hitTimeSeconds, magicType: 3, castSpeedRate: 1, hitOffsetAgent: { status: "agent", flyingTimeSeconds: 0 } });
    expect(read.status === "scheduled" && read.schedule.hitOffsetSeconds).toBe(0);
  });

  it("falls back to the MagicType table while the agent FlyingTime is unserved", () => {
    const row = rw7CastTimingCases["row 1177, hit 4000, cast speed 1.0"];
    const read = scheduleSkillCast(servedMFighterSlicesOf(row.slices, row.loopSlice), { hitTimeSeconds: row.hitTimeSeconds, magicType: row.magicType,
      castSpeedRate: 1, hitOffsetAgent: { status: "agent-flying-time-unserved", agent: "skill.el.1177" } });
    expect(read.status === "scheduled" && read.schedule).toEqual(scheduleOfCase(row));
  });

  it("schedules a loop slice cast without a served B at the B of casting speed 333, case row row 1177, hit 4000, cast speed 1.0 (q1)", () => {
    const row = rw7CastTimingCases["row 1177, hit 4000, cast speed 1.0"];
    expect(scheduleOfCase(row, null)).toEqual(scheduleOfCase(row));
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
