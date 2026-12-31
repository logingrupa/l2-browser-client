import { expect } from "vitest";
import type { SkillCastSchedule } from "../../../src/animation/skillCastSchedule";
import { startSkillCastStages, type SkillCastStageRunner } from "../../../src/animation/skillCastStageRunner";

export const firstMagicProcessTickSource = "MagicProcess 0x10511ab0 plays slice 0 when ActiveTime is 0, after the UpdateAnimation of that tick, so its clip gets no animation time in the first tick (rea-deliveries/20261230-cast-timing-rw7 q2.json, RW-17 cast-slice-ticks row 6 ms 2)";

export function startSkillCastStagesThroughTheFirstMagicProcessTick(schedule: SkillCastSchedule, hasTarget: boolean, magicType: number,
  firstTickSeconds: number): SkillCastStageRunner {
  const runner = startSkillCastStages(schedule, hasTarget, magicType);
  expect(runner.castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
  expect(runner.observe(null, firstTickSeconds)).toEqual([{ kind: "slice", atSeconds: firstTickSeconds, slice: 0, clip: schedule.slices[0]!.clip }]);
  return runner;
}
