export type SkillCastHitOffsetAgent =
  | { readonly status: "no-agent" }
  | { readonly status: "agent"; readonly flyingTimeSeconds: number }
  | { readonly status: "agent-flying-time-unserved"; readonly agent: string };

export const skillCastAgentFlyingTimeUnservedGap = "skill-cast-hit-offset-agent-flying-time-unserved:agent+0x74";

const shortestHitOffsetSeconds = Math.fround(0.15);
const longHitOffsetSeconds = Math.fround(0.4);
const longestHitOffsetSeconds = 2;
const zeroHitOffsetSeconds = 0;
const zeroOffsetMagicTypeWithAgent = 3;
const longestHitOffsetMagicType = 14;
const zeroHitOffsetMagicTypes: ReadonlySet<number> = new Set([3, 12]);
const longHitOffsetMagicTypes: ReadonlySet<number> = new Set([2, 5, 8, 10]);

function hitOffsetOfMagicTypeTable(magicType: number): number {
  if (longHitOffsetMagicTypes.has(magicType)) return longHitOffsetSeconds;
  if (zeroHitOffsetMagicTypes.has(magicType)) return zeroHitOffsetSeconds;
  return magicType === longestHitOffsetMagicType ? longestHitOffsetSeconds : shortestHitOffsetSeconds;
}

function hitOffsetOfAgentFlyingTime(flyingTimeSeconds: number, magicType: number): number {
  const flyingTime = Math.fround(flyingTimeSeconds);
  if (flyingTime >= shortestHitOffsetSeconds) return flyingTime;
  return magicType === zeroOffsetMagicTypeWithAgent ? zeroHitOffsetSeconds : shortestHitOffsetSeconds;
}

export function skillCastHitOffsetSeconds(magicType: number, agent: SkillCastHitOffsetAgent): number {
  return agent.status === "agent" ? hitOffsetOfAgentFlyingTime(agent.flyingTimeSeconds, magicType) : hitOffsetOfMagicTypeTable(magicType);
}

export function skillCastHitOffsetGapOf(agent: SkillCastHitOffsetAgent): string | null {
  return agent.status === "agent-flying-time-unserved" ? `${skillCastAgentFlyingTimeUnservedGap}:${agent.agent}` : null;
}

export function shortensFirstSliceDue(hitOffsetSeconds: number): boolean {
  return hitOffsetSeconds >= shortestHitOffsetSeconds;
}

export const firstSliceDueShorteningSeconds = shortestHitOffsetSeconds;
