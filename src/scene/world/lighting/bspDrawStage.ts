import { lightmapStageColourOperation, type LightmapColourOperation } from "../../../environment/model/nativeDrawLightingStates";
import type { LoadedNativeMaterial } from "../../../materials/ue2/babylon/loadNativeMaterial";
import type { ColourModifierStageModulation } from "../../../materials/ue2/model/bspColourModifierStage";
import { colourModifierClass } from "../../../materials/ue2/model/modifierChain";
import { rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";

export interface BspStageEligibility {
  readonly modulation: ColourModifierStageModulation;
  readonly rootChainWithoutColourModifier: boolean;
}

export function bspStageColourOperation(loaded: LoadedNativeMaterial): LightmapColourOperation {
  const rootClass = loaded.program.nodes.find(node => node.id === loaded.program.root)?.class;
  return lightmapStageColourOperation(rootClass === colourModifierClass);
}

function colourModifierStageModulationOf(operation: LightmapColourOperation): ColourModifierStageModulation {
  return operation.operation === "modulate" ? "modulate" : "modulate2x";
}

export function bspStageEligibility(loaded: LoadedNativeMaterial, plan: CompiledMaterialStagePlan): BspStageEligibility {
  return { modulation: colourModifierStageModulationOf(bspStageColourOperation(loaded)), rootChainWithoutColourModifier: !rootChainHoldsColourModifier(plan) };
}
