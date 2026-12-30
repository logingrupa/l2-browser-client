import type { SkillCastCasterTurn } from "../../../src/animation/skillCastCasterTurn";
import type { SkillCastAnimationContext } from "../../../src/animation/skillCastAnimationWiring";
import { localPlayerLastSliceOverrideFlagClear } from "../../../src/assets/native/skillAnimationSelection";
import type { SkillEffectAgentRead } from "../../../src/assets/native/skillgrpCastColumns";

export function servedSkillWithoutEffectAgent(): Promise<SkillEffectAgentRead> {
  return Promise.resolve({ status: "resolved", effectAgent: null });
}

export function recordedCasterTurn(): { readonly calls: string[]; readonly casterTurn: SkillCastCasterTurn } {
  const calls: string[] = [];
  return { calls, casterTurn: { start: targetEntityId => { calls.push(`start:${targetEntityId}`); }, end: () => { calls.push("end"); } } };
}

export function sandboxCasterContext(): Pick<SkillCastAnimationContext, "casterTurn" | "casterLastSliceOverride"> {
  return { casterTurn: recordedCasterTurn().casterTurn, casterLastSliceOverride: localPlayerLastSliceOverrideFlagClear };
}
