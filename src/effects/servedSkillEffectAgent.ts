import type { SkillCastHitOffsetAgent, SkillCastHitOffsetAgentOfSkill } from "../animation/skillCastHitOffset";
import type { SkillDescriptionOfSkill } from "../assets/native/skillgrpCastColumns";
import { hasExactKeys } from "../scene/world/nativeManifestRecordGuards";
import { lookupCastSkill, type CastSkillIndexRead, type CastSkillRecord } from "./castSkillIndex";

export const skillEffectAgentUnresolvedReasonPrefix = "skill-effect-agent-unresolved:";
export const skillEffectAgentNotExactQualifiedReasonPrefix = "skill-effect-agent-not-exact-qualified:";
export const skillEffectAgentFlyingTimeUndeclaredReasonPrefix = "skill-effect-agent-flying-time-undeclared:";
export const skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix = "skill-effect-agent-flying-time-declared-type:";
export const skillEffectAgentFlyingTimeUeZeroReasonPrefix = "skill-effect-agent-flying-time-ue-zero:";
export const exactQualifiedEffectAgentResolution = "exact-qualified-object";

export interface ServedSkillEffectAgent {
  readonly reference: string;
  readonly hitOffsetAgent: SkillCastHitOffsetAgent;
}

type EffectAgentSource = "exact-qualified-object" | "not-exact-qualified" | "unresolved";

interface FlyingTimeOfEffectAgent {
  readonly hitOffsetAgent: SkillCastHitOffsetAgent;
  readonly source: EffectAgentSource;
}

type EffectAgentSourceFields = Readonly<Record<(typeof effectAgentSourceFields)[number], string | null>>;

const effectAgentFields = ["reference", "resolution", "object", "package", "packageSha256", "flyingTime"] as const;
const effectAgentSourceFields = ["resolution", "object", "package", "packageSha256"] as const;
const authoredFlyingTimeFields = ["status", "seconds"] as const;
const classDefaultFlyingTimeFields = ["status", "seconds", "declaringClass"] as const;
const absentFlyingTimeFields = ["status", "reason"] as const;
const absentReasonPrefixesNamingTheReference = [skillEffectAgentUnresolvedReasonPrefix, skillEffectAgentNotExactQualifiedReasonPrefix] as const;
const absentReasonPrefixesNamingTheFlyingTimeDeclaration = [skillEffectAgentFlyingTimeUndeclaredReasonPrefix,
  skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, skillEffectAgentFlyingTimeUeZeroReasonPrefix] as const;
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

function requireNonEmptyStringOrNull(record: CastSkillRecord, value: unknown, field: string): string | null {
  return value === null ? null : requireNonEmptyString(record, value, field);
}

function exactQualifiedFlyingTime(hitOffsetAgent: SkillCastHitOffsetAgent): FlyingTimeOfEffectAgent {
  return { hitOffsetAgent, source: "exact-qualified-object" };
}

function absentFlyingTimeOfEffectAgent(record: CastSkillRecord, reference: string, reason: string): FlyingTimeOfEffectAgent {
  if (reason === `${skillEffectAgentUnresolvedReasonPrefix}${reference}`) return { hitOffsetAgent: { status: "unserved", agent: reference }, source: "unresolved" };
  if (reason === `${skillEffectAgentNotExactQualifiedReasonPrefix}${reference}`) return { hitOffsetAgent: { status: "no-agent" }, source: "not-exact-qualified" };
  if (absentReasonPrefixesNamingTheReference.some(prefix => reason.startsWith(prefix))) throw malformedEffectAgent(record, `reason ${reason} does not name ${reference}`);
  const declarationPrefix = absentReasonPrefixesNamingTheFlyingTimeDeclaration.find(prefix => reason.startsWith(prefix));
  if (declarationPrefix === undefined) throw malformedEffectAgent(record, `reason ${reason} has no served absent prefix`);
  if (reason === declarationPrefix) throw malformedEffectAgent(record, `reason ${reason} names nothing after its prefix`);
  if (declarationPrefix === skillEffectAgentFlyingTimeUeZeroReasonPrefix) {
    return exactQualifiedFlyingTime({ status: "flying-time", flyingTimeSeconds: ueZeroFlyingTimeSeconds });
  }
  return exactQualifiedFlyingTime({ status: "unserved", agent: reference });
}

function flyingTimeOfEffectAgent(record: CastSkillRecord, reference: string, flyingTime: unknown): FlyingTimeOfEffectAgent {
  if (hasExactKeys(flyingTime, authoredFlyingTimeFields) && flyingTime.status === "authored") {
    return exactQualifiedFlyingTime({ status: "flying-time", flyingTimeSeconds: requireFlyingTimeSeconds(record, flyingTime.seconds) });
  }
  if (hasExactKeys(flyingTime, classDefaultFlyingTimeFields) && flyingTime.status === "class-default") {
    requireNonEmptyString(record, flyingTime.declaringClass, "flyingTime declaringClass");
    return exactQualifiedFlyingTime({ status: "flying-time", flyingTimeSeconds: requireFlyingTimeSeconds(record, flyingTime.seconds) });
  }
  if (hasExactKeys(flyingTime, absentFlyingTimeFields) && flyingTime.status === "absent") {
    return absentFlyingTimeOfEffectAgent(record, reference, requireNonEmptyString(record, flyingTime.reason, "flyingTime reason"));
  }
  throw malformedEffectAgent(record, "flyingTime is not an authored, class-default or absent record with exactly its keys");
}

function sourceProblemOf(fields: EffectAgentSourceFields, source: EffectAgentSource): string | null {
  const { resolution, object, package: agentPackage, packageSha256 } = fields;
  if (source === "unresolved") {
    return effectAgentSourceFields.every(field => fields[field] === null) ? null : "serves an unresolved agent with a non-null resolution, object, package or packageSha256";
  }
  if (source === "not-exact-qualified") {
    return resolution !== null && resolution !== exactQualifiedEffectAgentResolution ? null : `serves a not exact qualified agent with resolution ${resolution}`;
  }
  return resolution === exactQualifiedEffectAgentResolution && object !== null && agentPackage !== null && packageSha256 !== null ? null
    : `serves a FlyingTime with resolution ${resolution} and not an exact qualified object, package and packageSha256`;
}

export function readServedSkillEffectAgent(record: CastSkillRecord): ServedSkillEffectAgent | null {
  const effectAgent = record.entry.effectAgent;
  if (effectAgent === undefined) return null;
  if (!hasExactKeys(effectAgent, effectAgentFields)) throw malformedEffectAgent(record, `does not carry exactly ${effectAgentFields.join(", ")}`);
  const reference = requireNonEmptyString(record, effectAgent.reference, "reference");
  const sourceFields: EffectAgentSourceFields = {
    resolution: requireNonEmptyStringOrNull(record, effectAgent.resolution, "resolution"), object: requireNonEmptyStringOrNull(record, effectAgent.object, "object"),
    package: requireNonEmptyStringOrNull(record, effectAgent.package, "package"),
    packageSha256: requireNonEmptyStringOrNull(record, effectAgent.packageSha256, "packageSha256"),
  };
  const { hitOffsetAgent, source } = flyingTimeOfEffectAgent(record, reference, effectAgent.flyingTime);
  const sourceProblem = sourceProblemOf(sourceFields, source);
  if (sourceProblem !== null) throw malformedEffectAgent(record, sourceProblem);
  return { reference, hitOffsetAgent };
}

export function skillCastHitOffsetAgentOfDescription(description: string, record: CastSkillRecord | null): SkillCastHitOffsetAgent {
  const unserved: SkillCastHitOffsetAgent = { status: "unserved", agent: description };
  if (record === null) return unserved;
  const served = readServedSkillEffectAgent(record);
  if (served === null) return unserved;
  if (served.reference !== description) throw malformedEffectAgent(record, `reference ${served.reference} is not the skillgrp description ${description}`);
  return served.hitOffsetAgent;
}

export function servedSkillCastHitOffsetAgents(descriptionOfSkill: SkillDescriptionOfSkill, castSkillIndex: CastSkillIndexRead): SkillCastHitOffsetAgentOfSkill {
  return async (skillId, level) => {
    const descriptionRead = await descriptionOfSkill(skillId, level);
    if (descriptionRead.status === "unresolved") return descriptionRead;
    if (descriptionRead.description === null) return { status: "resolved", agent: { status: "no-agent" } };
    if (castSkillIndex.status === "refused") return { status: "unresolved", reason: castSkillIndex.reason };
    try {
      return { status: "resolved", agent: skillCastHitOffsetAgentOfDescription(descriptionRead.description, lookupCastSkill(castSkillIndex.index, skillId, level)) };
    } catch (error) {
      if (error instanceof ServedSkillEffectAgentError) return { status: "unresolved", reason: error.message };
      throw error;
    }
  };
}
