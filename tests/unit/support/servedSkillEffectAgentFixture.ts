import { exactQualifiedEffectAgentResolution, skillEffectAgentAbsentFromSkillUskReasonPrefix } from "../../../src/effects/servedSkillEffectAgent";

export const reaSkillAgentsSource = "rea-deliveries/20261230-cast-timing-rw7 agents-flying-time.json sha256 fb959e60af37bde7e393d3025bb85e8d5ee9fbcfc83c8b46e4fb9e27a3cc8f62";

const reaSkillAgentPackage = "Skill.usk";
const reaSkillAgentPackageSha256 = "30b9a60d2a27c12d7fb9826a38772b3932c4ad66ab5f0638e8128813898463f5";

export interface ServedSkillEffectAgentRecordOptions {
  readonly skillId: number;
  readonly level: number;
  readonly reference: string;
  readonly flyingTime: Readonly<Record<string, unknown>>;
  readonly resolution?: string;
  readonly object?: string;
}

export function servedDescriptionActionRecordId(skillId: number, level: number): string {
  return `interlude:skill:${skillId}:level:${level}:native-description-action`;
}

export function servedSkillEffectAgentRecord({ skillId, level, reference, flyingTime, resolution = exactQualifiedEffectAgentResolution,
  object = reference }: ServedSkillEffectAgentRecordOptions) {
  return { id: servedDescriptionActionRecordId(skillId, level),
    effectAgent: { reference, resolution, object, package: reaSkillAgentPackage, packageSha256: reaSkillAgentPackageSha256, flyingTime } };
}

export function absentFromSkillUskEffectAgentRecord(skillId: number, level: number, reference: string) {
  return { id: servedDescriptionActionRecordId(skillId, level),
    effectAgent: { reference, resolution: null, object: null, package: null, packageSha256: null,
      flyingTime: { status: "absent", reason: `${skillEffectAgentAbsentFromSkillUskReasonPrefix}${reference}` } } };
}
