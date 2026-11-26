import type { FixedFunctionActorLights } from "../../src/environment/model/fixedFunctionActorLighting";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import {
  createFixedFunctionActorLightUniformArrays, fixedFunctionActorLightUniformNames, fixedFunctionActorVertexLightingStatements, writeFixedFunctionActorLightUniformArrays,
} from "../../src/materials/ue2/babylon/fixedFunctionActorVertexLighting";
import { litDiffuseVaryingName } from "../../src/materials/ue2/babylon/fragmentChain";
import { skinnedNormalAttributeName } from "../../src/materials/ue2/babylon/skinnedVertexLighting";
import { sourceFromWorldMatrixColumns, sourcePositionToWorld } from "../../src/world/sourceFrame";
import { evaluateGlslStatements, GlslArray, GlslMatrix, GlslVector, type GlslValue } from "./glslStatementEvaluator";

export type ColumnMajorMatrix4 = readonly number[];

export const identityMatrix4: ColumnMajorMatrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const float4Components = 4;

function vectorsOf(flat: readonly number[], size: number): GlslVector[] {
  return Array.from({ length: flat.length / size }, (_, index) => new GlslVector(flat.slice(index * size, index * size + size)));
}

const matrixOf = (columns: ColumnMajorMatrix4) => new GlslMatrix(vectorsOf(columns, float4Components));

export function worldVectorOfSource(source: NativeVector3): NativeVector3 {
  const world = sourcePositionToWorld({ x: source[0], y: source[1], z: source[2] });
  return [world.x, world.y, world.z];
}

export interface FixedFunctionActorShaderVertex {
  readonly worldPosition: NativeVector3;
  readonly localNormal: NativeVector3;
  readonly finalWorld: ColumnMajorMatrix4;
}

export function fixedFunctionActorShaderDiffuse(lights: FixedFunctionActorLights, vertex: FixedFunctionActorShaderVertex): NativeVector3 {
  const arrays = createFixedFunctionActorLightUniformArrays();
  writeFixedFunctionActorLightUniformArrays(arrays, lights);
  const names = fixedFunctionActorLightUniformNames;
  const bindings = new Map<string, GlslValue>([
    [names.diffuse, new GlslArray(vectorsOf(arrays.diffuse, float4Components))],
    [names.positionRange, new GlslArray(vectorsOf(arrays.positionRange, float4Components))],
    [names.direction, new GlslArray(vectorsOf(arrays.direction, float4Components))],
    [names.attenuationFalloff, new GlslArray(vectorsOf(arrays.attenuationFalloff, float4Components))],
    [names.coneType, new GlslArray(vectorsOf(arrays.coneType, float4Components))],
    [names.globalAmbient, new GlslVector(arrays.globalAmbient.asArray())],
    [names.sourceFromWorld, matrixOf(sourceFromWorldMatrixColumns)],
    ["finalWorld", matrixOf(vertex.finalWorld)],
    ["ue2WorldPosition", new GlslVector([...vertex.worldPosition, 1])],
    [skinnedNormalAttributeName, new GlslVector(vertex.localNormal)],
  ]);
  const litDiffuse = evaluateGlslStatements(fixedFunctionActorVertexLightingStatements, bindings).get(litDiffuseVaryingName);
  if (!(litDiffuse instanceof GlslVector) || litDiffuse.components.length !== 3) throw new Error(`The fixed-function actor statements write no vec3 ${litDiffuseVaryingName}.`);
  return [litDiffuse.components[0]!, litDiffuse.components[1]!, litDiffuse.components[2]!];
}

export function fixedFunctionActorShaderDiffuseAtSource(lights: FixedFunctionActorLights, sourcePosition: NativeVector3, sourceNormal: NativeVector3): NativeVector3 {
  return fixedFunctionActorShaderDiffuse(lights, { worldPosition: worldVectorOfSource(sourcePosition), localNormal: worldVectorOfSource(sourceNormal), finalWorld: identityMatrix4 });
}
