import { absoluteFloat32, dotProductFloat32 } from "./lightmapRebuild/nativeFloatOperations";
import { resolvedResult, type LightmapRebuildResult, type NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import { LIGHT_SAMPLE_INTENSITY_CONSTANTS } from "./lightSampleIntensityEngineConstants";

export type LightSampler =
  | { readonly effect: "point"; readonly position: NativeVector3; readonly radius: number }
  | { readonly effect: "spot"; readonly position: NativeVector3; readonly radius: number; readonly direction: NativeVector3; readonly cone: number };

export interface LightVertexSample {
  readonly worldPosition: NativeVector3;
  readonly worldNormal: NativeVector3;
}

export type UnportedLightSamplerEffectReason = `static-mesh-light-effect-unported:${number}`;

const { pointFalloffCubicScale, pointFalloffSquareScale, pointFalloffOffset, coneUnitScale } = LIGHT_SAMPLE_INTENSITY_CONSTANTS;
const pointLightEffect = 0;
const spotLightEffect = 12;

export function lightSamplerForEffect(lightEffect: number): LightmapRebuildResult<LightSampler["effect"], UnportedLightSamplerEffectReason> {
  if (lightEffect === pointLightEffect) return resolvedResult("point");
  if (lightEffect === spotLightEffect) return resolvedResult("spot");
  return { status: "unresolved", reason: `static-mesh-light-effect-unported:${lightEffect}` };
}

function pointAttenuation(distance: number, radius: number, delta: NativeVector3, normal: NativeVector3): number {
  const dot = dotProductFloat32(delta, normal);
  if (dot <= 0 || distance > radius) return 0;
  const unitDistance = Math.fround(distance / radius);
  const falloff = Math.fround((((pointFalloffCubicScale.value * unitDistance) * unitDistance) * unitDistance
    - (pointFalloffSquareScale.value * unitDistance) * unitDistance) + pointFalloffOffset.value);
  const incidence = absoluteFloat32(Math.fround(dot / radius));
  return Math.fround((incidence * (falloff / unitDistance)) * pointFalloffCubicScale.value);
}

function spotConeRamp(sampler: Extract<LightSampler, { effect: "spot" }>, delta: NativeVector3, distanceSquared: number, distance: number): number {
  const coneCosine = Math.fround(1 - sampler.cone * coneUnitScale.value);
  const inverseConeWidth = Math.fround(1 / (1 - coneCosine));
  const toVertex: NativeVector3 = [Math.fround(-delta[0]), Math.fround(-delta[1]), Math.fround(-delta[2])];
  const { direction } = sampler;
  const alignment = dotProductFloat32(direction, toVertex);
  if (alignment <= 0 || Math.fround(coneCosine * coneCosine) * distanceSquared >= Math.fround(alignment * alignment)) return 0;
  const bias = Math.fround(inverseConeWidth * coneCosine);
  const ramp = Math.fround((inverseConeWidth * alignment) / distance - bias);
  return Math.fround(ramp * ramp);
}

export function lightSampleIntensity(sampler: LightSampler, sample: LightVertexSample): number {
  const { position } = sampler, { worldPosition, worldNormal } = sample;
  const delta: NativeVector3 = [Math.fround(position[0] - worldPosition[0]), Math.fround(position[1] - worldPosition[1]), Math.fround(position[2] - worldPosition[2])];
  const distanceSquared = dotProductFloat32(delta, delta);
  const distance = Math.fround(Math.sqrt(distanceSquared));
  const attenuation = pointAttenuation(distance, sampler.radius, delta, worldNormal);
  if (sampler.effect === "point" || attenuation <= 0) return attenuation;
  return Math.fround(attenuation * spotConeRamp(sampler, delta, distanceSquared, distance));
}
