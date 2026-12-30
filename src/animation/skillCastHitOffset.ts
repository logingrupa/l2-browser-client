export type SkillCastHitOffsetAgent =
  | { readonly status: "no-agent" }
  | { readonly status: "flying-time"; readonly flyingTimeSeconds: number }
  | { readonly status: "unserved"; readonly agent: string };

export type SkillCastHitOffsetAgentRead =
  | { readonly status: "resolved"; readonly agent: SkillCastHitOffsetAgent }
  | { readonly status: "unresolved"; readonly reason: string };

export type SkillCastHitOffsetAgentOfSkill = (skillId: number, level: number) => Promise<SkillCastHitOffsetAgentRead>;

export type SkillCastHitOffsetRead =
  | { readonly status: "resolved"; readonly hitOffsetSeconds: number }
  | { readonly status: "gap"; readonly reason: string };

export const skillCastAgentFlyingTimeUnservedGap = "skill-cast-hit-offset-agent-flying-time-unserved:agent+0x74";

const shortestHitOffsetSeconds = Math.fround(0.15);
const longHitOffsetSeconds = Math.fround(0.4);
const longestHitOffsetSeconds = 2;
const zeroHitOffsetSeconds = 0;
const longestHitOffsetMagicType = 14;
const zeroHitOffsetAgentMagicType = 3;
const zeroHitOffsetMagicTypes: ReadonlySet<number> = new Set([zeroHitOffsetAgentMagicType, 12]);
const longHitOffsetMagicTypes: ReadonlySet<number> = new Set([2, 5, 8, 10]);

function hitOffsetOfMagicTypeTable(magicType: number): number {
  if (longHitOffsetMagicTypes.has(magicType)) return longHitOffsetSeconds;
  if (zeroHitOffsetMagicTypes.has(magicType)) return zeroHitOffsetSeconds;
  return magicType === longestHitOffsetMagicType ? longestHitOffsetSeconds : shortestHitOffsetSeconds;
}

function hitOffsetOfAgentFlyingTime(magicType: number, flyingTimeSeconds: number): number {
  if (flyingTimeSeconds >= shortestHitOffsetSeconds) return flyingTimeSeconds;
  return magicType === zeroHitOffsetAgentMagicType ? zeroHitOffsetSeconds : shortestHitOffsetSeconds;
}

export function skillCastHitOffsetOf(magicType: number, agent: SkillCastHitOffsetAgent): SkillCastHitOffsetRead {
  if (agent.status === "unserved") return { status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${agent.agent}` };
  const hitOffsetSeconds = agent.status === "flying-time" ? hitOffsetOfAgentFlyingTime(magicType, agent.flyingTimeSeconds) : hitOffsetOfMagicTypeTable(magicType);
  return { status: "resolved", hitOffsetSeconds };
}

export function shortensFirstSliceDue(hitOffsetSeconds: number): boolean {
  return hitOffsetSeconds >= shortestHitOffsetSeconds;
}

export const firstSliceDueShorteningSeconds = shortestHitOffsetSeconds;
