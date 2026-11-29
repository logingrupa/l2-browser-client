import type { SkillHitTimeOfCast } from "../../world/sandboxSkillHitTime";
import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { createSkillgrpColumnOfSkill, parseSkillgrpSkillColumn, type SkillgrpColumnReader } from "./skillgrpSkillColumns";

const millisecondsPerSecond = 1000;

function skillHitTimeUnresolvedReason(skillId: number, level: number): string {
  return `skill-hit-time-unresolved:${skillId}:${level}`;
}

const readHitTimeMilliseconds: SkillgrpColumnReader<number> = (row, rowProblem) => {
  const hitTimeSeconds = row.hit_time;
  if (typeof hitTimeSeconds !== "number" || !Number.isFinite(hitTimeSeconds) || hitTimeSeconds < 0) {
    throw rowProblem("has no finite non-negative hit_time");
  }
  return Math.round(hitTimeSeconds * millisecondsPerSecond);
};

export function parseSkillgrpHitTimes(input: unknown, manifest: string, catalogRecordCount: number): ReadonlyMap<string, number> {
  return parseSkillgrpSkillColumn(input, manifest, catalogRecordCount, readHitTimeMilliseconds);
}

export function createSkillgrpHitTimeOfCast(readTable: ServedNativeTableReader, signal: AbortSignal): SkillHitTimeOfCast {
  const hitTimeOfSkill = createSkillgrpColumnOfSkill(readTable, signal, readHitTimeMilliseconds, skillHitTimeUnresolvedReason);
  return async (skillId, level) => {
    const hitTime = await hitTimeOfSkill(skillId, level);
    return hitTime.status === "resolved" ? { status: "resolved", milliseconds: hitTime.value } : hitTime;
  };
}
