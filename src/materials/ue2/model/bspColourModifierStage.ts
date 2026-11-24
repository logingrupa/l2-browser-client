import { rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "./stagePlan";

export type ColourModifierStageModulation = "modulate" | "modulate2x";

export interface BspColourModifierStage {
  readonly modulation: ColourModifierStageModulation;
  readonly sunZoneAmbient: boolean;
}

export function bspColourModifierStage(plan: CompiledMaterialStagePlan, modulation: ColourModifierStageModulation): BspColourModifierStage {
  return { modulation, sunZoneAmbient: !rootChainHoldsColourModifier(plan) };
}
