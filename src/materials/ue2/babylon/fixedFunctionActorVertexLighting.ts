import { Matrix, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { direct3dDirectionalLight, direct3dSpotLight } from "../../../environment/model/direct3dLightRecordFill";
import {
  FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS, fixedFunctionActorGlobalAmbient, fixedFunctionActorLightDiffuse, type FixedFunctionActorLights,
} from "../../../environment/model/fixedFunctionActorLighting";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../../environment/model/skinnedActorLightingConstants";
import { sourceFromWorldMatrixColumns } from "../../../world/sourceFrame";
import { litDiffuseVaryingName } from "./fragmentChain";
import { glslWholeNumberVector3Literal, skinnedLightUniformNames, skinnedNormalAttributeName } from "./skinnedVertexLighting";

export const fixedFunctionActorLightUniformNames = {
  diffuse: "ue2FixedLightDiffuse",
  positionRange: "ue2FixedLightPositionRange",
  direction: "ue2FixedLightDirection",
  attenuationFalloff: "ue2FixedLightAttenuationFalloff",
  coneType: "ue2FixedLightConeType",
  globalAmbient: "ue2FixedGlobalAmbient",
  sourceFromWorld: skinnedLightUniformNames.sourceFromWorld,
} as const;

const disabledFixedFunctionSlotType = 0;

const slotCount = SKINNED_ACTOR_LIGHTING_CONSTANTS.direct3dSlotCount.value;
const names = fixedFunctionActorLightUniformNames;
const float4Components = 4;
const renormalizedZeroNormalLiteral = glslWholeNumberVector3Literal(FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS.renormalizedZeroNormalDirection.runtimeDefault);

export const fixedFunctionActorVertexLightingUniforms: readonly string[] = Object.values(fixedFunctionActorLightUniformNames);

export const fixedFunctionActorVertexLightingDeclarations: readonly string[] = [
  `attribute vec3 ${skinnedNormalAttributeName};`,
  `uniform vec4 ${names.diffuse}[${slotCount}];`,
  `uniform vec4 ${names.positionRange}[${slotCount}];`,
  `uniform vec4 ${names.direction}[${slotCount}];`,
  `uniform vec4 ${names.attenuationFalloff}[${slotCount}];`,
  `uniform vec4 ${names.coneType}[${slotCount}];`,
  `uniform vec4 ${names.globalAmbient};`,
  `uniform mat4 ${names.sourceFromWorld};`,
];

export const fixedFunctionActorVertexLightingStatements: readonly string[] = [
  `  vec3 ue2FixedSourcePosition = (${names.sourceFromWorld} * ue2WorldPosition).xyz;`,
  `  mat3 ue2FixedLinearColumns = mat3(${names.sourceFromWorld}) * mat3(finalWorld);`,
  "  vec3 ue2FixedCofactor0 = cross(ue2FixedLinearColumns[1], ue2FixedLinearColumns[2]);",
  "  vec3 ue2FixedCofactor1 = cross(ue2FixedLinearColumns[2], ue2FixedLinearColumns[0]);",
  "  vec3 ue2FixedCofactor2 = cross(ue2FixedLinearColumns[0], ue2FixedLinearColumns[1]);",
  "  float ue2FixedDeterminantSign = sign(dot(ue2FixedLinearColumns[0], ue2FixedCofactor0));",
  `  vec3 ue2FixedNormalSum = ue2FixedDeterminantSign * (mat3(ue2FixedCofactor0, ue2FixedCofactor1, ue2FixedCofactor2) * ${skinnedNormalAttributeName});`,
  "  float ue2FixedNormalLengthSquared = dot(ue2FixedNormalSum, ue2FixedNormalSum);",
  `  vec3 ue2FixedNormal = ue2FixedNormalLengthSquared == 0.0 ? ${renormalizedZeroNormalLiteral} : ue2FixedNormalSum * inversesqrt(ue2FixedNormalLengthSquared);`,
  "  vec3 ue2FixedDiffuse = vec3(0.0);",
  `  for (int ue2FixedSlot = 0; ue2FixedSlot < ${slotCount}; ue2FixedSlot++) {`,
  `    vec4 ue2FixedCone = ${names.coneType}[ue2FixedSlot];`,
  `    if (ue2FixedCone.w == ${disabledFixedFunctionSlotType.toFixed(1)}) continue;`,
  `    vec3 ue2FixedAxis = ${names.direction}[ue2FixedSlot].xyz;`,
  "    float ue2FixedAxisLengthSquared = dot(ue2FixedAxis, ue2FixedAxis);",
  "    vec3 ue2FixedTravel = ue2FixedAxisLengthSquared == 0.0 ? vec3(0.0) : ue2FixedAxis * inversesqrt(ue2FixedAxisLengthSquared);",
  "    vec3 ue2FixedToLight = -ue2FixedTravel;",
  "    float ue2FixedTerm = 1.0;",
  `    if (ue2FixedCone.w != ${direct3dDirectionalLight.toFixed(1)}) {`,
  `      vec3 ue2FixedOffset = ${names.positionRange}[ue2FixedSlot].xyz - ue2FixedSourcePosition;`,
  "      float ue2FixedDistance = length(ue2FixedOffset);",
  `      if (ue2FixedDistance > ${names.positionRange}[ue2FixedSlot].w) continue;`,
  "      ue2FixedToLight = ue2FixedDistance == 0.0 ? vec3(0.0) : ue2FixedOffset / ue2FixedDistance;",
  `      vec4 ue2FixedAttenuation = ${names.attenuationFalloff}[ue2FixedSlot];`,
  "      ue2FixedTerm = 1.0 / (ue2FixedAttenuation.x + ue2FixedAttenuation.y * ue2FixedDistance + ue2FixedAttenuation.z * ue2FixedDistance * ue2FixedDistance);",
  `      if (ue2FixedCone.w == ${direct3dSpotLight.toFixed(1)}) {`,
  "        float ue2FixedRho = -dot(ue2FixedTravel, ue2FixedToLight);",
  "        ue2FixedTerm *= ue2FixedRho > ue2FixedCone.x ? 1.0 : ue2FixedRho <= ue2FixedCone.y ? 0.0"
    + " : pow((ue2FixedRho - ue2FixedCone.y) / (ue2FixedCone.x - ue2FixedCone.y), ue2FixedAttenuation.w);",
  "      }",
  "    }",
  `    ue2FixedDiffuse += ${names.diffuse}[ue2FixedSlot].rgb * ue2FixedTerm * max(dot(ue2FixedNormal, ue2FixedToLight), 0.0);`,
  "  }",
  `  ${litDiffuseVaryingName} = clamp(${names.globalAmbient}.rgb + ue2FixedDiffuse, 0.0, 1.0);`,
];

export interface FixedFunctionActorLightUniformArrays {
  readonly diffuse: number[];
  readonly positionRange: number[];
  readonly direction: number[];
  readonly attenuationFalloff: number[];
  readonly coneType: number[];
  readonly globalAmbient: Vector4;
}

export interface FixedFunctionActorLightUniformValues {
  write(lights: FixedFunctionActorLights): void;
}

function writeSlot(target: number[], slot: number, values: readonly [number, number, number, number]): void {
  for (let component = 0; component < float4Components; component += 1) target[slot * float4Components + component] = values[component]!;
}

export function writeFixedFunctionActorLightUniformArrays(arrays: FixedFunctionActorLightUniformArrays, lights: FixedFunctionActorLights): void {
  if (lights.committedSlots.length !== slotCount) throw new Error(`Fixed-function actor lighting reads ${slotCount} committed light slots, not ${lights.committedSlots.length}.`);
  lights.committedSlots.forEach((record, slot) => {
    if (record === null) {
      for (const target of [arrays.diffuse, arrays.positionRange, arrays.direction, arrays.attenuationFalloff]) writeSlot(target, slot, [0, 0, 0, 0]);
      writeSlot(arrays.coneType, slot, [0, 0, 0, disabledFixedFunctionSlotType]);
      return;
    }
    writeSlot(arrays.diffuse, slot, fixedFunctionActorLightDiffuse(record));
    writeSlot(arrays.positionRange, slot, [record.position[0], record.position[1], record.position[2], record.range]);
    writeSlot(arrays.direction, slot, [record.direction[0], record.direction[1], record.direction[2], 0]);
    writeSlot(arrays.attenuationFalloff, slot, [record.attenuation[0], record.attenuation[1], record.attenuation[2], record.falloff]);
    writeSlot(arrays.coneType, slot, [Math.cos(record.theta / 2), Math.cos(record.phi / 2), 0, record.type]);
  });
  arrays.globalAmbient.set(...fixedFunctionActorGlobalAmbient(lights.ambient), 0);
}

const zeroSlotArray = () => new Array<number>(slotCount * float4Components).fill(0);

export function createFixedFunctionActorLightUniformArrays(): FixedFunctionActorLightUniformArrays {
  return { diffuse: zeroSlotArray(), positionRange: zeroSlotArray(), direction: zeroSlotArray(), attenuationFalloff: zeroSlotArray(), coneType: zeroSlotArray(),
    globalAmbient: Vector4.Zero() };
}

export function bindFixedFunctionActorLightUniforms(material: ShaderMaterial): FixedFunctionActorLightUniformValues {
  material.setMatrix(names.sourceFromWorld, Matrix.FromArray(sourceFromWorldMatrixColumns));
  const arrays = createFixedFunctionActorLightUniformArrays();
  material.setArray4(names.diffuse, arrays.diffuse);
  material.setArray4(names.positionRange, arrays.positionRange);
  material.setArray4(names.direction, arrays.direction);
  material.setArray4(names.attenuationFalloff, arrays.attenuationFalloff);
  material.setArray4(names.coneType, arrays.coneType);
  material.setVector4(names.globalAmbient, arrays.globalAmbient);
  return { write: lights => writeFixedFunctionActorLightUniformArrays(arrays, lights) };
}
