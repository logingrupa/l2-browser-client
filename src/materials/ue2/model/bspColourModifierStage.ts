import { LIGHTING_CONSTANTS } from "./constants/lightingConstants";

export type ColourModifierStageModulation = "modulate" | "modulate2x";

export interface BspColourModifierStage {
  readonly modulation: ColourModifierStageModulation;
  readonly sunZoneAmbient: boolean;
}

export const colourModifierStageScale: Readonly<Record<ColourModifierStageModulation, number>> = {
  modulate: LIGHTING_CONSTANTS.lightmapModulateScale.runtimeDefault,
  modulate2x: LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault,
};
