import type { SkillCastHitOffsetAgent, SkillCastHitOffsetAgentOfSkill } from "../animation/skillCastHitOffset";
import type { SkillEffectAgentOfSkill } from "../assets/native/skillgrpCastColumns";
import { hasExactKeys } from "../scene/world/nativeManifestRecordGuards";
import { lookupCastSkill, type CastSkillIndexRead, type CastSkillRecord } from "./castSkillIndex";

export const skillEffectAgentUnresolvedReasonPrefix = "skill-effect-agent-unresolved:";
export const skillEffectAgentNotExactQualifiedReasonPrefix = "skill-effect-agent-not-exact-qualified:";
export const skillEffectAgentFlyingTimeUndeclaredReasonPrefix = "skill-effect-agent-flying-time-undeclared:";
export const skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix = "skill-effect-agent-flying-time-declared-type:";
export const skillEffectAgentFlyingTimeUeZeroReasonPrefix = "skill-effect-agent-flying-time-ue-zero:";

export interface ServedSkillEffectAgent {
  readonly reference: string;
  readonly hitOffsetAgent: SkillCastHitOffsetAgent;
}

const effectAgentFields = ["reference", "resolution", "object", "package", "packageSha256", "flyingTime"] as const;
const effectAgentSourceFields = ["resolution", "object", "package", "packageSha256"] as const;
const authoredFlyingTimeFields = ["status", "seconds"] as const;
const classDefaultFlyingTimeFields = ["status", "seconds", "declaringClass"] as const;
const absentFlyingTimeFields = ["status", "reason"] as const;
const absentReasonPrefixesNamingTheReference = [skillEffectAgentUnresolvedReasonPrefix, skillEffectAgentNotExactQualifiedReasonPrefix] as const;
const absentReasonPrefixesKeepingTheAgentUnserved = [skillEffectAgentUnresolvedReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix,
  skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix] as const;
const ueZeroFlyingTimeSeconds = 0;

class ServedSkillEffectAgentError extends Error {}

function malformedEffectAgent(record: CastSkillRecord, problem: string): ServedSkillEffectAgentError {
  return new ServedSkillEffectAgentError(`Served effect component record ${record.id} effectAgent ${problem}.`);
}

function requireFlyingTimeSeconds(record: CastSkillRecord, seconds: unknown): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) throw malformedEffectAgent(record, "flyingTime seconds is not a finite number");
  return seconds;
}

function requireNonEmptyString(record: CastSkillRecord, value: unknown, field: string): string {
  if (typeof value !== "string" || value === "") throw malformedEffectAgent(record, `${field} is not a non-empty string`);
  return value;
}

function absentFlyingTimeAgent(record: CastSkillRecord, reference: string, reason: string): SkillCastHitOffsetAgent {
  const namingPrefix = absentReasonPrefixesNamingTheReference.find(prefix => reason.startsWith(prefix));
  if (namingPrefix !== undefined && reason !== `${namingPrefix}${reference}`) throw malformedEffectAgent(record, `reason ${reason} does not name ${reference}`);
  if (namingPrefix === skillEffectAgentNotExactQualifiedReasonPrefix) return { status: "no-agent" };
  if (absentReasonPrefixesKeepingTheAgentUnserved.some(prefix => reason.startsWith(prefix))) return { status: "unserved", agent: reference };
  if (reason.startsWith(skillEffectAgentFlyingTimeUeZeroReasonPrefix)) return { status: "flying-time", flyingTimeSeconds: ueZeroFlyingTimeSeconds };
  throw malformedEffectAgent(record, `reason ${reason} has no served absent prefix`);
}

function hitOffsetAgentOfFlyingTime(record: CastSkillRecord, reference: string, flyingTime: unknown): SkillCastHitOffsetAgent {
  if (hasExactKeys(flyingTime, authoredFlyingTimeFields) && flyingTime.status === "authored") {
    return { status: "flying-time", flyingTimeSeconds: requireFlyingTimeSeconds(record, flyingTime.seconds) };
  }
  if (hasExactKeys(flyingTime, classDefaultFlyingTimeFields) && flyingTime.status === "class-default") {
    requireNonEmptyString(record, flyingTime.declaringClass, "flyingTime declaringClass");
    return { status: "flying-time", flyingTimeSeconds: requireFlyingTimeSeconds(record, flyingTime.seconds) };
  }
  if (hasExactKeys(flyingTime, absentFlyingTimeFields) && flyingTime.status === "absent") {
    return absentFlyingTimeAgent(record, reference, requireNonEmptyString(record, flyingTime.reason, "flyingTime reason"));
  }
  throw malformedEffectAgent(record, "flyingTime is not an authored, class-default or absent record with exactly its keys");
}

export function readServedSkillEffectAgent(record: CastSkillRecord): ServedSkillEffectAgent | null {
  const effectAgent = record.entry.effectAgent;
  if (effectAgent === undefined) return null;
  if (!hasExactKeys(effectAgent, effectAgentFields)) throw malformedEffectAgent(record, `does not carry exactly ${effectAgentFields.join(", ")}`);
  const reference = requireNonEmptyString(record, effectAgent.reference, "reference");
  for (const field of effectAgentSourceFields) {
    if (effectAgent[field] !== null) requireNonEmptyString(record, effectAgent[field], field);
  }
  return { reference, hitOffsetAgent: hitOffsetAgentOfFlyingTime(record, reference, effectAgent.flyingTime) };
}

export function skillCastHitOffsetAgentOfDescription(description: string, record: CastSkillRecord | null): SkillCastHitOffsetAgent {
  const unserved: SkillCastHitOffsetAgent = { status: "unserved", agent: description };
  if (record === null) return unserved;
  const served = readServedSkillEffectAgent(record);
  if (served === null) return unserved;
  if (served.reference !== description) throw malformedEffectAgent(record, `reference ${served.reference} is not the skillgrp description ${description}`);
  return served.hitOffsetAgent;
}

export function servedSkillCastHitOffsetAgents(effectAgentOfSkill: SkillEffectAgentOfSkill, castSkillIndex: CastSkillIndexRead): SkillCastHitOffsetAgentOfSkill {
  return async (skillId, level) => {
    const description = await effectAgentOfSkill(skillId, level);
    if (description.status === "unresolved") return description;
    if (description.effectAgent === null) return { status: "resolved", agent: { status: "no-agent" } };
    if (castSkillIndex.status === "refused") return { status: "unresolved", reason: castSkillIndex.reason };
    try {
      return { status: "resolved", agent: skillCastHitOffsetAgentOfDescription(description.effectAgent, lookupCastSkill(castSkillIndex.index, skillId, level)) };
    } catch (error) {
      if (error instanceof ServedSkillEffectAgentError) return { status: "unresolved", reason: error.message };
      throw error;
    }
  };
}
