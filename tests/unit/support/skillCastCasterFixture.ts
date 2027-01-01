import type { SkillCastCasterTurn } from "../../../src/animation/skillCastCasterTurn";
import type { SkillCastHitOffsetAgentRead } from "../../../src/animation/skillCastHitOffset";
import type { SkillCastAnimationContext } from "../../../src/animation/skillCastAnimationWiring";
import { localPlayerLastSliceOverrideFlagClear } from "../../../src/assets/native/skillAnimationSelection";
import { createPawnEquipmentApplyQueue } from "../../../src/assets/native/pawnEquipmentApplyQueue";

export function servedSkillWithoutHitOffsetAgent(): Promise<SkillCastHitOffsetAgentRead> {
  return Promise.resolve({ status: "resolved", agent: { status: "no-agent" } });
}

export function recordedCasterTurn(): { readonly calls: string[]; readonly casterTurn: SkillCastCasterTurn } {
  const calls: string[] = [];
  return { calls, casterTurn: { start: targetEntityId => { calls.push(`start:${targetEntityId}`); }, end: () => { calls.push("end"); } } };
}

export function sandboxCasterContext(): Pick<SkillCastAnimationContext, "casterTurn" | "casterLastSliceOverride" | "casterEquipmentApply"
  | "casterMeleeAttack" | "casterStopMove" | "casterDead"> {
  return { casterTurn: recordedCasterTurn().casterTurn, casterLastSliceOverride: localPlayerLastSliceOverrideFlagClear,
    casterEquipmentApply: createPawnEquipmentApplyQueue("user-pawn"), casterMeleeAttack: { stopNativeAction: () => undefined },
    casterStopMove: () => undefined, casterDead: () => false };
}
