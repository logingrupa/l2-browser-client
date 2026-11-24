export type ColourModifierStageModulation = "modulate" | "modulate2x";

export interface BspColourModifierStage {
  readonly modulation: ColourModifierStageModulation;
  readonly sunZoneAmbient: boolean;
}
