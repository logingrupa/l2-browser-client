import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "./nativePlane";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "./staticMeshHardwareLightingEngineConstants";

export interface HardwareLightImportanceSource {
  readonly effect: number;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly radius: number;
  readonly brightness: number;
  readonly cone: number;
}

const { importanceScale, coneByteScale, gl2ShaderSunImportanceScore, spotLightEffects, sunImportanceScore } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;
export const sunLightEffect = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.sunLightEffect.value;
const spotLightEffectSet: ReadonlySet<number> = new Set(spotLightEffects.value);
const f32 = Math.fround;

export const isSpotLightEffect = (effect: number) => spotLightEffectSet.has(effect);

function sizeSquared(vector: NativeVector3): number {
  return f32(vector[0] * vector[0] + vector[1] * vector[1] + vector[2] * vector[2]);
}

function unitVector(vector: NativeVector3): NativeVector3 {
  const squared = sizeSquared(vector);
  if (squared === 0) return [0, 0, 0];
  const scale = f32(1 / f32(Math.sqrt(squared)));
  return [f32(vector[0] * scale), f32(vector[1] * scale), f32(vector[2] * scale)];
}

function insideSpotCone(light: HardwareLightImportanceSource, sphere: NativePlane): boolean {
  const unit = unitVector([f32(sphere[0] - light.position[0]), f32(sphere[1] - light.position[1]), f32(sphere[2] - light.position[2])]);
  const dot = f32(unit[1] * light.direction[1] + unit[0] * light.direction[0] + unit[2] * light.direction[2]);
  if (!(dot > 0)) return false;
  const cone = f32(1 - light.cone * coneByteScale.value);
  return f32(cone * cone) < dot;
}

const wrapInt32 = (value: number) => value | 0;

export function staticMeshHardwareLightImportance(light: HardwareLightImportanceSource, sphere: NativePlane, gl2Shader: boolean): number {
  if (light.effect === sunLightEffect) return gl2Shader ? gl2ShaderSunImportanceScore.value : sunImportanceScore.value;
  if (isSpotLightEffect(light.effect) && !insideSpotCone(light, sphere)) return 0;
  const delta: NativeVector3 = [f32(light.position[0] - sphere[0]), f32(light.position[1] - sphere[1]), f32(light.position[2] - sphere[2])];
  const radius = f32(light.radius + sphere[3]);
  const radiusSquared = f32(radius * radius);
  const beforeRound = f32((1 - sizeSquared(delta) / radiusSquared) * light.brightness * importanceScale.value);
  const score = Math.floor(beforeRound + 0.5);
  return gl2Shader && score !== 0 ? wrapInt32(score + 1) : score;
}
