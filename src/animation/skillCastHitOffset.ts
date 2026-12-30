export type SkillCastHitOffsetAgent =
  | { readonly status: "no-agent" }
  | { readonly status: "agent"; readonly agent: string };

export type SkillCastHitOffsetRead =
  | { readonly status: "resolved"; readonly hitOffsetSeconds: number }
  | { readonly status: "gap"; readonly reason: string };

export const skillCastAgentFlyingTimeUnservedGap = "skill-cast-hit-offset-agent-flying-time-unserved:agent+0x74";

const shortestHitOffsetSeconds = Math.fround(0.15);
const longHitOffsetSeconds = Math.fround(0.4);
const longestHitOffsetSeconds = 2;
const zeroHitOffsetSeconds = 0;
const longestHitOffsetMagicType = 14;
const zeroHitOffsetMagicTypes: ReadonlySet<number> = new Set([3, 12]);
const longHitOffsetMagicTypes: ReadonlySet<number> = new Set([2, 5, 8, 10]);

function hitOffsetOfMagicTypeTable(magicType: number): number {
  if (longHitOffsetMagicTypes.has(magicType)) return longHitOffsetSeconds;
  if (zeroHitOffsetMagicTypes.has(magicType)) return zeroHitOffsetSeconds;
  return magicType === longestHitOffsetMagicType ? longestHitOffsetSeconds : shortestHitOffsetSeconds;
}

export function skillCastHitOffsetOf(magicType: number, agent: SkillCastHitOffsetAgent): SkillCastHitOffsetRead {
  if (agent.status === "agent") return { status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${agent.agent}` };
  return { status: "resolved", hitOffsetSeconds: hitOffsetOfMagicTypeTable(magicType) };
}

export function shortensFirstSliceDue(hitOffsetSeconds: number): boolean {
  return hitOffsetSeconds >= shortestHitOffsetSeconds;
}

export const firstSliceDueShorteningSeconds = shortestHitOffsetSeconds;
