import type { SkillCastHitOffsetAgent } from "../../../src/animation/skillCastHitOffset";
import { scheduleSkillCast, type SkillCastSchedule, type SkillCastSlicesInput } from "../../../src/animation/skillCastSchedule";

const castWithoutAgent: SkillCastHitOffsetAgent = { status: "no-agent" };

export function scheduledSkillCastOrThrow(input: SkillCastSlicesInput, hitTimeSeconds: number, magicType: number, castSpeedRate: number | null = null,
  hitOffsetAgent: SkillCastHitOffsetAgent = castWithoutAgent): SkillCastSchedule {
  const read = scheduleSkillCast(input, { hitTimeSeconds, magicType, castSpeedRate, hitOffsetAgent });
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}
