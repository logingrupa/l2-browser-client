import { Matrix, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../../environment/model/skinnedActorLightingConstants";
import type { SkinningVertexShaderRegisters } from "../../../environment/model/skinningVertexShaderRegisters";
import { sourceFromWorldMatrixColumns } from "../../../world/sourceFrame";
import { litDiffuseVaryingName } from "./fragmentChain";

export const skinnedLightUniformNames = {
  pointPositions: "ue2SkinLightPosition",
  pointDiffuse: "ue2SkinLightDiffuse",
  pointAttenuations: "ue2SkinLightAttenuation",
  sunDirection: "ue2SkinSunDirection",
  sunDiffuse: "ue2SkinSunDiffuse",
  ambient: "ue2SkinAmbient",
  sourceFromWorld: "ue2SourceFromWorld",
} as const;

export const skinnedNormalAttributeName = "normal";

const slotCount = SKINNED_ACTOR_LIGHTING_CONSTANTS.direct3dSlotCount.value;
const names = skinnedLightUniformNames;
export const glslWholeNumberVector3Literal = (vector: readonly [number, number, number]) => `vec3(${vector.map(component => component.toFixed(1)).join(", ")})`;
const zeroNormalDirectionLiteral = glslWholeNumberVector3Literal(SKINNED_ACTOR_LIGHTING_CONSTANTS.zeroNormalDirection.value);

export const skinnedVertexLightingUniforms: readonly string[] = Object.values(skinnedLightUniformNames);

export const skinnedVertexLightingDeclarations: readonly string[] = [
  `attribute vec3 ${skinnedNormalAttributeName};`,
  `uniform vec4 ${names.pointPositions}[${slotCount}];`,
  `uniform vec4 ${names.pointDiffuse}[${slotCount}];`,
  `uniform vec4 ${names.pointAttenuations}[${slotCount}];`,
  `uniform vec4 ${names.sunDirection};`,
  `uniform vec4 ${names.sunDiffuse};`,
  `uniform vec4 ${names.ambient};`,
  `uniform mat4 ${names.sourceFromWorld};`,
];

export const skinnedVertexLightingStatements: readonly string[] = [
  `  vec3 ue2SkinSourcePosition = (${names.sourceFromWorld} * ue2WorldPosition).xyz;`,
  `  vec3 ue2SkinSourceNormalSum = mat3(${names.sourceFromWorld}) * (mat3(finalWorld) * ${skinnedNormalAttributeName});`,
  `  vec3 ue2SkinSourceNormal = dot(ue2SkinSourceNormalSum, ue2SkinSourceNormalSum) == 0.0 ? ${zeroNormalDirectionLiteral} : normalize(ue2SkinSourceNormalSum);`,
  `  vec3 ue2SkinDiffuse = ${names.sunDiffuse}.xyz * max(dot(-${names.sunDirection}.xyz, ue2SkinSourceNormal), 0.0);`,
  `  for (int ue2SkinSlot = 0; ue2SkinSlot < ${slotCount}; ue2SkinSlot++) {`,
  `    vec3 ue2SkinToLight = ${names.pointPositions}[ue2SkinSlot].xyz - ue2SkinSourcePosition;`,
  "    float ue2SkinInverseDistance = inversesqrt(dot(ue2SkinToLight, ue2SkinToLight));",
  "    float ue2SkinDistance = 1.0 / ue2SkinInverseDistance;",
  "    float ue2SkinFacing = max(dot(ue2SkinToLight * ue2SkinInverseDistance, ue2SkinSourceNormal), 0.0);",
  `    float ue2SkinOutOfRange = ${names.pointAttenuations}[ue2SkinSlot].z < ue2SkinDistance ? 1.0 : 0.0;`,
  `    float ue2SkinAttenuation = ${names.pointAttenuations}[ue2SkinSlot].x + ${names.pointAttenuations}[ue2SkinSlot].y * ue2SkinDistance;`,
  "    float ue2SkinAttenuationSquared = ue2SkinAttenuation * ue2SkinAttenuation;",
  "    float ue2SkinDivisor = -ue2SkinAttenuationSquared >= ue2SkinAttenuationSquared ? 1.0 : ue2SkinAttenuation;",
  `    ue2SkinDiffuse += (ue2SkinFacing - ue2SkinOutOfRange * ue2SkinFacing) * ${names.pointDiffuse}[ue2SkinSlot].xyz * (1.0 / ue2SkinDivisor);`,
  "  }",
  `  ${litDiffuseVaryingName} = clamp(ue2SkinDiffuse + ${names.ambient}.xyz, 0.0, 1.0);`,
];

export interface SkinningLightUniformValues {
  write(registers: SkinningVertexShaderRegisters): void;
}

const float4Components = 4;

function writeFloat4List(target: number[], registers: readonly (readonly number[])[]): void {
  registers.forEach((register, slot) => { for (let component = 0; component < float4Components; component += 1) target[slot * float4Components + component] = register[component]!; });
}

export function bindSkinnedVertexLightingUniforms(material: ShaderMaterial): SkinningLightUniformValues {
  material.setMatrix(names.sourceFromWorld, Matrix.FromArray(sourceFromWorldMatrixColumns));
  const pointPositions = new Array<number>(slotCount * float4Components).fill(0), pointDiffuse = new Array<number>(slotCount * float4Components).fill(0);
  const pointAttenuations = new Array<number>(slotCount * float4Components).fill(0);
  const sunDirection = Vector4.Zero(), sunDiffuse = Vector4.Zero(), ambient = Vector4.Zero();
  material.setArray4(names.pointPositions, pointPositions);
  material.setArray4(names.pointDiffuse, pointDiffuse);
  material.setArray4(names.pointAttenuations, pointAttenuations);
  material.setVector4(names.sunDirection, sunDirection);
  material.setVector4(names.sunDiffuse, sunDiffuse);
  material.setVector4(names.ambient, ambient);
  return {
    write(registers) {
      writeFloat4List(pointPositions, registers.pointPositions);
      writeFloat4List(pointDiffuse, registers.pointDiffuse);
      writeFloat4List(pointAttenuations, registers.pointAttenuations);
      sunDirection.set(...registers.sunDirection);
      sunDiffuse.set(...registers.sunDiffuse);
      ambient.set(...registers.ambient);
    },
  };
}
