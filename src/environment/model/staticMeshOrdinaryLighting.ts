import { lightSampleIntensity, type LightSampler, type LightVertexSample } from "./lightSampleIntensity";
import { bgrOf, fColorFromPlane, saturatingAddBgra, type BgraBytes, type BgrBytes } from "./nativeColourBytes";
import type { NativePlane } from "./nativePlane";
import { STATIC_MESH_ORDINARY_LIGHTING_CONSTANTS } from "./staticMeshOrdinaryLightingEngineConstants";

export interface StaticMeshOrdinaryLight {
  readonly colour: NativePlane;
  readonly sampler: LightSampler;
}

const { scaleGlowGain } = STATIC_MESH_ORDINARY_LIGHTING_CONSTANTS;
const darkContribution: BgraBytes = [0, 0, 0, 0];

export function staticMeshOrdinaryLightGain(scaleGlow: number): number {
  return Math.fround(Math.fround(scaleGlow) * scaleGlowGain.value);
}

export function staticMeshOrdinaryLightContribution(colour: NativePlane, gain: number, intensity: number): BgraBytes {
  const channel = (component: number) => Math.fround(Math.fround(component * gain) * intensity);
  return fColorFromPlane([channel(colour[0]), channel(colour[1]), channel(colour[2]), 0]);
}

export function staticMeshOrdinaryVertexColour(lights: readonly StaticMeshOrdinaryLight[], gain: number, sample: LightVertexSample): BgrBytes {
  return bgrOf(lights.reduce((colour, light) => saturatingAddBgra(colour, staticMeshOrdinaryLightContribution(light.colour, gain,
    lightSampleIntensity(light.sampler, sample))), darkContribution));
}
