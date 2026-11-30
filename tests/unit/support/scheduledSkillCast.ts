import { scheduleSkillCast, type SkillCastSchedule, type SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";

export function scheduledSkillCastOrThrow(input: SkillCastSlicesInput, hitTimeSeconds: number, magicType: number): SkillCastSchedule {
  const read = scheduleSkillCast(input, hitTimeSeconds, magicType);
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}
