import { lightmapStageColourOperation, type LightmapColourOperation } from "../../../environment/model/nativeDrawLightingStates";
import type { LoadedNativeMaterial } from "../../../materials/ue2/babylon/loadNativeMaterial";
import { bspColourModifierStage, type BspColourModifierStage, type ColourModifierStageModulation } from "../../../materials/ue2/model/bspColourModifierStage";
import type { CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";

const colourModifierClass = "Engine.ColorModifier";

export function bspStageColourOperation(loaded: LoadedNativeMaterial): LightmapColourOperation {
  const rootClass = loaded.program.nodes.find(node => node.id === loaded.program.root)?.class;
  return lightmapStageColourOperation(rootClass === colourModifierClass);
}

export function colourModifierStageModulationOf(operation: LightmapColourOperation): ColourModifierStageModulation {
  return operation.operation === "modulate" ? "modulate" : "modulate2x";
}

export function bspDrawColourModifierStage(loaded: LoadedNativeMaterial, plan: CompiledMaterialStagePlan): BspColourModifierStage {
  return bspColourModifierStage(plan, colourModifierStageModulationOf(bspStageColourOperation(loaded)));
}
