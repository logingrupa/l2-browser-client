import { scheduleSkillCast, type SkillCastSchedule, type SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";

export function scheduledSkillCastOrThrow(input: SkillCastSlicesInput, hitTimeSeconds: number, magicType: number,
  castSpeedRate: number | null = null): SkillCastSchedule {
  const read = scheduleSkillCast(input, { hitTimeSeconds, magicType, castSpeedRate, hitOffsetAgent: { status: "no-agent" } });
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}
