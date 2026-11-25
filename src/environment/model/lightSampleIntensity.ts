import { absoluteFloat32, dotProductFloat32 } from "./lightmapRebuild/nativeFloatOperations";
import { resolvedResult, type LightmapRebuildResult, type NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import { LIGHT_SAMPLE_INTENSITY_CONSTANTS } from "./lightSampleIntensityEngineConstants";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "./staticMeshHardwareLightingEngineConstants";

type PositionedLightSamplerEffect = "point" | "non-incidence" | "cylinder" | "quadratic-non-incidence";

export type LightSampler =
  | { readonly effect: PositionedLightSamplerEffect; readonly position: NativeVector3; readonly radius: number }
  | { readonly effect: "spot"; readonly position: NativeVector3; readonly radius: number; readonly direction: NativeVector3; readonly cone: number }
  | { readonly effect: "sunlight"; readonly direction: NativeVector3 };

type PositionedLightSampler = Exclude<LightSampler, { effect: "sunlight" }>;

export interface LightVertexSample {
  readonly worldPosition: NativeVector3;
  readonly worldNormal: NativeVector3;
}

type UnportedLightSamplerEffectReason = `static-mesh-light-effect-unported:${number}`;

const {
  pointFalloffCubicScale, pointFalloffSquareScale, pointFalloffOffset, coneUnitScale, nonIncidenceBias, sunlightIncidenceScale, cylinderAttenuationFloor,
  pointLightEffect, nonIncidenceLightEffect, cylinderLightEffect, quadraticNonIncidenceLightEffect,
} = LIGHT_SAMPLE_INTENSITY_CONSTANTS;
const { spotLightEffects, sunLightEffect } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;

const lightSamplerEffectByLightEffect: ReadonlyMap<number, LightSampler["effect"]> = new Map<number, LightSampler["effect"]>([
  [pointLightEffect.value, "point"], ...spotLightEffects.value.map(effect => [effect, "spot"] as const), [nonIncidenceLightEffect.value, "non-incidence"],
  [cylinderLightEffect.value, "cylinder"], [sunLightEffect.value, "sunlight"], [quadraticNonIncidenceLightEffect.value, "quadratic-non-incidence"],
]);

export function lightSamplerForEffect(lightEffect: number): LightmapRebuildResult<LightSampler["effect"], UnportedLightSamplerEffectReason> {
  const effect = lightSamplerEffectByLightEffect.get(lightEffect);
  return effect === undefined ? { status: "unresolved", reason: `static-mesh-light-effect-unported:${lightEffect}` } : resolvedResult(effect);
}

interface LightToVertex {
  readonly delta: NativeVector3;
  readonly distanceSquared: number;
  readonly distance: number;
}

function lightToVertex(position: NativeVector3, worldPosition: NativeVector3): LightToVertex {
  const delta: NativeVector3 = [Math.fround(position[0] - worldPosition[0]), Math.fround(position[1] - worldPosition[1]), Math.fround(position[2] - worldPosition[2])];
  const distanceSquared = dotProductFloat32(delta, delta);
  return { delta, distanceSquared, distance: Math.fround(Math.sqrt(distanceSquared)) };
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

function spotConeRamp(sampler: Extract<LightSampler, { effect: "spot" }>, toLight: LightToVertex): number {
  const { delta, distanceSquared, distance } = toLight;
  const coneCosine = Math.fround(1 - sampler.cone * coneUnitScale.value);
  const inverseConeWidth = Math.fround(1 / (1 - coneCosine));
  const toVertex: NativeVector3 = [Math.fround(-delta[0]), Math.fround(-delta[1]), Math.fround(-delta[2])];
  const alignment = dotProductFloat32(sampler.direction, toVertex);
  if (alignment <= 0 || Math.fround(coneCosine * coneCosine) * distanceSquared >= Math.fround(alignment * alignment)) return 0;
  const bias = Math.fround(inverseConeWidth * coneCosine);
  const ramp = Math.fround((inverseConeWidth * alignment) / distance - bias);
  return Math.fround(ramp * ramp);
}

function nonIncidenceIntensity(radius: number, toLight: LightToVertex, normal: NativeVector3): number {
  if (!(dotProductFloat32(toLight.delta, normal) > 0 && toLight.distance < radius)) return 0;
  const root = Math.sqrt(nonIncidenceBias.value - toLight.distance / radius);
  return Math.fround(root + root);
}

function cylinderIntensity(radius: number, toLight: LightToVertex): number {
  if (!(toLight.distance < radius)) return 0;
  const { delta } = toLight;
  const xSquared = Math.fround(delta[0] * delta[0]), ySquared = Math.fround(delta[1] * delta[1]), radiusSquared = Math.fround(radius * radius);
  const attenuation = Math.fround(1 - (xSquared + ySquared) / radiusSquared);
  const clampedAttenuation = attenuation > cylinderAttenuationFloor.value ? attenuation : 0;
  return Math.fround(clampedAttenuation + clampedAttenuation);
}

function quadraticNonIncidenceIntensity(radius: number, toLight: LightToVertex, normal: NativeVector3): number {
  const radiusSquared = Math.fround(radius * radius);
  if (!(dotProductFloat32(toLight.delta, normal) > 0 && toLight.distanceSquared < radiusSquared)) return 0;
  const falloff = nonIncidenceBias.value - toLight.distanceSquared / radiusSquared;
  return Math.fround(falloff + falloff);
}

export function sunlightSampleIntensity(direction: NativeVector3, normal: NativeVector3): number {
  const incidence = dotProductFloat32(direction, normal);
  return incidence < 0 ? Math.fround(incidence * sunlightIncidenceScale.value) : 0;
}

function positionedLightIntensity(sampler: PositionedLightSampler, sample: LightVertexSample): number {
  const toLight = lightToVertex(sampler.position, sample.worldPosition), normal = sample.worldNormal;
  if (sampler.effect === "non-incidence") return nonIncidenceIntensity(sampler.radius, toLight, normal);
  if (sampler.effect === "cylinder") return cylinderIntensity(sampler.radius, toLight);
  if (sampler.effect === "quadratic-non-incidence") return quadraticNonIncidenceIntensity(sampler.radius, toLight, normal);
  const attenuation = pointAttenuation(toLight.distance, sampler.radius, toLight.delta, normal);
  if (sampler.effect !== "spot" || attenuation <= 0) return attenuation;
  return Math.fround(attenuation * spotConeRamp(sampler, toLight));
}

export function lightSampleIntensity(sampler: LightSampler, sample: LightVertexSample): number {
  return sampler.effect === "sunlight" ? sunlightSampleIntensity(sampler.direction, sample.worldNormal) : positionedLightIntensity(sampler, sample);
}
