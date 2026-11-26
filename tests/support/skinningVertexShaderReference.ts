import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../src/environment/model/skinnedActorLightingConstants";
import type { SkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";

const dot = (left: readonly number[], right: readonly number[]) => left[0]! * right[0]! + left[1]! * right[1]! + left[2]! * right[2]!;

export function skinningVertexShaderDiffuse(registers: SkinningVertexShaderRegisters, sourcePosition: NativeVector3, sourceNormal: NativeVector3): NativeVector3 {
  const squaredLength = dot(sourceNormal, sourceNormal);
  const normal = squaredLength === 0 ? SKINNED_ACTOR_LIGHTING_CONSTANTS.zeroNormalDirection.value : sourceNormal.map(component => component / Math.sqrt(squaredLength));
  const sunFacing = Math.max(0, -dot(registers.sunDirection, normal));
  const sum = [0, 1, 2].map(channel => registers.sunDiffuse[channel]! * sunFacing);
  registers.pointPositions.forEach((lightPosition, slot) => {
    const toLight = [0, 1, 2].map(axis => lightPosition[axis]! - sourcePosition[axis]!);
    const inverseDistance = 1 / Math.sqrt(dot(toLight, toLight)), distance = 1 / inverseDistance;
    const facing = Math.max(0, dot(toLight.map(component => component * inverseDistance), normal));
    const attenuation = registers.pointAttenuations[slot]!;
    const outOfRange = attenuation[2] < distance ? 1 : 0;
    const linear = attenuation[0] + attenuation[1] * distance;
    const divisor = -(linear * linear) >= linear * linear ? 1 : linear;
    for (let channel = 0; channel < 3; channel += 1) sum[channel] = sum[channel]! + (facing - outOfRange * facing) * registers.pointDiffuse[slot]![channel]! * (1 / divisor);
  });
  const saturated = (channel: number) => Math.min(1, Math.max(0, sum[channel]! + registers.ambient[channel]!));
  return [saturated(0), saturated(1), saturated(2)];
}
