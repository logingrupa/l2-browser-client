import type { ServedNativeTableReader } from "./fetchServedNativeTable";
import { createSkillgrpColumnOfSkill, type SkillgrpColumnOfSkill, type SkillgrpColumnReader } from "./skillgrpSkillColumns";

const longestSkillAnimationToken = 64;

function skillAnimationTokenUnresolvedReason(skillId: number, level: number): string {
  return `skill-anim-token-unresolved:${skillId}:${level}`;
}

const readSkillAnimationToken: SkillgrpColumnReader<string> = (row, rowProblem) => {
  const token = row.animation;
  if (typeof token !== "string" || token.length > longestSkillAnimationToken) throw rowProblem("has no animation string");
  return token;
};

export function createSkillgrpAnimationTokenOfSkill(readTable: ServedNativeTableReader, signal: AbortSignal): SkillgrpColumnOfSkill<string> {
  return createSkillgrpColumnOfSkill(readTable, signal, readSkillAnimationToken, skillAnimationTokenUnresolvedReason);
}
