import type { SkillCastCasterTurn } from "../../../src/animation/skillCastCasterTurn";
import type { SkillCastAnimationContext } from "../../../src/animation/skillCastAnimationWiring";
import { localPlayerLastSliceOverrideFlagClear } from "../../../src/assets/native/skillAnimationSelection";

export function recordedCasterTurn(): { readonly calls: string[]; readonly casterTurn: SkillCastCasterTurn } {
  const calls: string[] = [];
  return { calls, casterTurn: { start: targetEntityId => { calls.push(`start:${targetEntityId}`); }, end: () => { calls.push("end"); } } };
}

export function sandboxCasterContext(): Pick<SkillCastAnimationContext, "casterTurn" | "casterLastSliceOverride"> {
  return { casterTurn: recordedCasterTurn().casterTurn, casterLastSliceOverride: localPlayerLastSliceOverrideFlagClear };
}
