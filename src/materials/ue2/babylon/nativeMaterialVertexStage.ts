import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Shaders/ShadersInclude/bonesDeclaration";
import "@babylonjs/core/Shaders/ShadersInclude/bonesVertex";
import {
  hasLitDiffuseVarying, isActorFixedFunctionVertexLighting, isLightmapLighting, isSkinnedVertexLighting, isStaticVertexLighting, type MaterialLighting,
} from "../model/lighting";
import { fixedFunctionActorVertexLightingDeclarations, fixedFunctionActorVertexLightingStatements, fixedFunctionActorVertexLightingUniforms } from "./fixedFunctionActorVertexLighting";
import { forwardViewDepthExpression } from "./fogViewDepth";
import {
  hardwareLightDiffuseAttributeName, hardwareSunNormalAttributeName, instanceColourAttributeName, lightmapCoordinatesVaryingName, litDiffuseVaryingName,
  staticMeshAmbientUniformName, sunDiffuseUniformName, sunDirectionUniformName,
} from "./fragmentChain";
import { skinnedNormalAttributeName, skinnedVertexLightingDeclarations, skinnedVertexLightingStatements, skinnedVertexLightingUniforms } from "./skinnedVertexLighting";

const lightmapCoordinatesAttribute = "uv2";
export const vertexStageUniforms = ["world", "view", "viewProjection"];

export function vertexSourceFor(scene: Scene, lighting: MaterialLighting): string {
  const lightmapped = isLightmapLighting(lighting), litDiffuseVarying = hasLitDiffuseVarying(lighting), staticVertexLit = isStaticVertexLighting(lighting);
  const skinnedVertexLit = isSkinnedVertexLighting(lighting), actorFixedFunctionLit = isActorFixedFunctionVertexLighting(lighting);
  return [
    "precision highp float;",
    "attribute vec3 position;",
    "attribute vec2 uv;",
    ...(lightmapped ? [`attribute vec2 ${lightmapCoordinatesAttribute};`, `varying vec2 ${lightmapCoordinatesVaryingName};`] : []),
    ...(staticVertexLit ? [`attribute vec4 ${instanceColourAttributeName};`, `attribute vec3 ${hardwareLightDiffuseAttributeName};`,
      `attribute vec3 ${hardwareSunNormalAttributeName};`, `uniform vec4 ${staticMeshAmbientUniformName};`, `uniform vec3 ${sunDirectionUniformName};`,
      `uniform vec3 ${sunDiffuseUniformName};`] : []),
    ...(skinnedVertexLit ? skinnedVertexLightingDeclarations : []),
    ...(actorFixedFunctionLit ? fixedFunctionActorVertexLightingDeclarations : []),
    ...(litDiffuseVarying ? [`varying vec3 ${litDiffuseVaryingName};`] : []),
    "#include<bonesDeclaration>",
    "uniform mat4 world;",
    "uniform mat4 view;",
    "uniform mat4 viewProjection;",
    "varying vec2 ue2TextureCoordinates;",
    "varying float ue2ViewDepth;",
    "void main() {",
    "  mat4 finalWorld = world;",
    "#include<bonesVertex>",
    "  vec4 ue2WorldPosition = finalWorld * vec4(position, 1.0);",
    "  ue2TextureCoordinates = uv;",
    ...(lightmapped ? [`  ${lightmapCoordinatesVaryingName} = ${lightmapCoordinatesAttribute};`] : []),
    ...(staticVertexLit ? [`  ${litDiffuseVaryingName} = clamp(${instanceColourAttributeName}.rgb + ${staticMeshAmbientUniformName}.rgb + ${hardwareLightDiffuseAttributeName}`
      + ` + max(dot(${hardwareSunNormalAttributeName}, -${sunDirectionUniformName}), 0.0) * ${sunDiffuseUniformName}, 0.0, 1.0);`] : []),
    ...(skinnedVertexLit ? skinnedVertexLightingStatements : []),
    ...(actorFixedFunctionLit ? fixedFunctionActorVertexLightingStatements : []),
    `  ue2ViewDepth = ${forwardViewDepthExpression(scene, "view * ue2WorldPosition")};`,
    "  gl_Position = viewProjection * ue2WorldPosition;",
    "}",
  ].join("\n");
}

export function vertexAttributesFor(lighting: MaterialLighting): string[] {
  if (isLightmapLighting(lighting)) return ["position", "uv", lightmapCoordinatesAttribute];
  if (isSkinnedVertexLighting(lighting) || isActorFixedFunctionVertexLighting(lighting)) return ["position", "uv", skinnedNormalAttributeName];
  return isStaticVertexLighting(lighting) ? ["position", "uv", instanceColourAttributeName, hardwareLightDiffuseAttributeName, hardwareSunNormalAttributeName] : ["position", "uv"];
}

export function vertexStageUniformsFor(lighting: MaterialLighting): string[] {
  if (isSkinnedVertexLighting(lighting)) return [...vertexStageUniforms, ...skinnedVertexLightingUniforms];
  if (isActorFixedFunctionVertexLighting(lighting)) return [...vertexStageUniforms, ...fixedFunctionActorVertexLightingUniforms];
  return isStaticVertexLighting(lighting) ? [...vertexStageUniforms, staticMeshAmbientUniformName, sunDirectionUniformName, sunDiffuseUniformName] : vertexStageUniforms;
}
