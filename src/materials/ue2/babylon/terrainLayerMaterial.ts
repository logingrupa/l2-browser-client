import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import { worldDistanceToSource } from "../../../world/sourceFrame";
import { TERRAIN_LAYER_CONSTANTS } from "../model/constants/terrainLayerConstants";
import { FOG_DISABLED, type FogState } from "../model/fog";
import type { TerrainMaskPacking } from "../model/terrainLayers";
import { createFogUniformsBinding } from "./fogUniforms";
import { forwardViewDepthExpression } from "./fogViewDepth";
import {
  buildTerrainLayerFragmentChain, litDiffuseVaryingName, terrainLayerRowUName, terrainLayerRowVName, terrainLayerSamplerName, terrainMaskCoordinatesVaryingName,
  terrainMaskSamplerName, terrainNativePositionVaryingName,
} from "./fragmentChain";
import type { TerrainLayerLighting } from "./terrainLayerLighting";

export type TerrainLayerUvRow = readonly [number, number, number, number];

export interface TerrainLayerUvRowPair {
  readonly rowU: TerrainLayerUvRow;
  readonly rowV: TerrainLayerUvRow;
}

export interface TerrainLayerCompositePosition {
  readonly authoredIndex: number;
  readonly diffuseIsTransparent: boolean;
  readonly diffuse: BaseTexture;
}

export interface TerrainLayerTextures {
  readonly positions: readonly TerrainLayerCompositePosition[];
  readonly packing: TerrainMaskPacking;
  readonly masks: readonly BaseTexture[];
  readonly quadGridSize: readonly [number, number];
  dispose(): void;
}

export interface TerrainLayerMaterial {
  readonly material: ShaderMaterial;
  readonly constantIds: readonly string[];
  update(fog: FogState): void;
  dispose(): void;
}

const terrainFogFamily = "fog-colour";
const vertexStageUniforms = ["world", "view", "viewProjection"];
const unlitAttributes = ["position", "uv"];
const litAttributes = [...unlitAttributes, "color"];
const babylonDepthFunctionByComparison = { "less-equal": Constants.LEQUAL } as const;
const { depth: { runtimeDefault: terrainDepth }, layerSampler: { runtimeDefault: terrainLayerSampler } } = TERRAIN_LAYER_CONSTANTS;
const singleLevelSamplingModeByFilter = { linear: Texture.BILINEAR_SAMPLINGMODE } as const;
const terrainConstantIds = Object.values(TERRAIN_LAYER_CONSTANTS).map(row => row.id);
const terrainQuadGridVaryingName = "ue2TerrainQuadGrid";

export function terrainQuadGridVertexStatements(quadGridSize: readonly [number, number]): string[] {
  const { stretchStartGrid, stretchDivisor } = TERRAIN_LAYER_CONSTANTS.maskUv.runtimeDefault;
  const dimension = `vec2(${quadGridSize[0].toFixed(1)}, ${quadGridSize[1].toFixed(1)})`;
  return [
    `  vec2 ue2TerrainDirectGrid = uv * ${dimension} - 0.5;`,
    `  vec2 ue2TerrainStretchedGrid = (uv - 0.5 / ${dimension} - ${stretchStartGrid.toFixed(1)} / ${stretchDivisor.toFixed(1)}) / (1.0 / ${dimension} - 1.0 / ${stretchDivisor.toFixed(1)});`,
    `  ${terrainQuadGridVaryingName} = floor(mix(ue2TerrainDirectGrid, ue2TerrainStretchedGrid, step(vec2(${(stretchStartGrid + 0.5).toFixed(1)}), ue2TerrainDirectGrid)) + 0.5);`,
  ];
}

function terrainVertexSource(scene: Scene, isLit: boolean, quadGridSize: readonly [number, number]): string {
  return [
    "precision highp float;",
    "attribute vec3 position;",
    "attribute vec2 uv;",
    ...(isLit ? ["attribute vec4 color;", `varying vec3 ${litDiffuseVaryingName};`] : []),
    "uniform mat4 world;",
    "uniform mat4 view;",
    "uniform mat4 viewProjection;",
    `varying vec3 ${terrainNativePositionVaryingName};`,
    `varying vec2 ${terrainMaskCoordinatesVaryingName};`,
    `varying vec2 ${terrainQuadGridVaryingName};`,
    "varying float ue2ViewDepth;",
    "void main() {",
    "  vec4 ue2WorldPosition = world * vec4(position, 1.0);",
    `  ${terrainNativePositionVaryingName} = position.xzy * ${worldDistanceToSource(1).toFixed(1)};`,
    `  ${terrainMaskCoordinatesVaryingName} = uv;`,
    ...terrainQuadGridVertexStatements(quadGridSize),
    ...(isLit ? [`  ${litDiffuseVaryingName} = color.rgb;`] : []),
    `  ue2ViewDepth = ${forwardViewDepthExpression(scene, "view * ue2WorldPosition")};`,
    "  gl_Position = viewProjection * ue2WorldPosition;",
    "}",
  ].join("\n");
}

export function createTerrainLayerTextures(scene: Scene, name: string, positions: readonly TerrainLayerCompositePosition[], packing: TerrainMaskPacking,
  quadGridSize: readonly [number, number]): TerrainLayerTextures {
  const masks = packing.maskTextures.map((mask, maskTexture) => {
    const texture = RawTexture.CreateRGBATexture(mask.pixels.rgba, mask.pixels.width, mask.pixels.height, scene, false, false,
      singleLevelSamplingModeByFilter[terrainLayerSampler.filter]);
    texture.name = `${name} masks ${maskTexture}`;
    texture.gammaSpace = false;
    texture.anisotropicFilteringLevel = terrainLayerSampler.anisotropy;
    texture.wrapU = mask.clampU ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
    texture.wrapV = mask.clampV ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
    return texture;
  });
  return {
    positions, packing, masks, quadGridSize,
    dispose: () => {
      for (const position of positions) position.diffuse.dispose();
      for (const mask of masks) mask.dispose();
    },
  };
}

export function createTerrainLayerMaterial(scene: Scene, name: string, textures: TerrainLayerTextures, rows: readonly TerrainLayerUvRowPair[],
  lighting: TerrainLayerLighting): TerrainLayerMaterial {
  if (textures.positions.length === 0) throw new RangeError("A terrain layer material needs its base layer.");
  if (rows.length !== textures.positions.length) throw new RangeError(`Terrain layer material ${name} has ${rows.length} UV rows for ${textures.positions.length} layers.`);
  const isLit = lighting === "vertex-diffuse-modulate2x";
  const { packing } = textures;
  const chain = buildTerrainLayerFragmentChain({
    positions: textures.positions.map((position, layerPosition) => ({ authoredIndex: position.authoredIndex, diffuseIsTransparent: position.diffuseIsTransparent,
      weight: layerPosition === 0 ? null : packing.layerWeights[layerPosition - 1]! })),
    maskTextureCount: textures.masks.length, quadBits: { ...packing.quadBits, gridVaryingName: terrainQuadGridVaryingName }, quadGridSize: textures.quadGridSize,
  }, lighting);
  const material = new ShaderMaterial(name, scene, { vertexSource: terrainVertexSource(scene, isLit, textures.quadGridSize), fragmentSource: chain.fragmentSource }, {
    attributes: isLit ? litAttributes : unlitAttributes, uniforms: [...vertexStageUniforms, ...chain.uniforms], samplers: [...chain.samplers],
  });
  material.doNotSerialize = true;
  material.backFaceCulling = true;
  material.depthFunction = babylonDepthFunctionByComparison[terrainDepth.comparison];
  material.disableDepthWrite = !terrainDepth.write;
  textures.positions.forEach((position, layerPosition) => {
    material.setTexture(terrainLayerSamplerName(layerPosition), position.diffuse);
    material.setVector4(terrainLayerRowUName(layerPosition), new Vector4(...rows[layerPosition]!.rowU));
    material.setVector4(terrainLayerRowVName(layerPosition), new Vector4(...rows[layerPosition]!.rowV));
  });
  textures.masks.forEach((mask, maskTexture) => material.setTexture(terrainMaskSamplerName(maskTexture), mask));
  const fogUniforms = createFogUniformsBinding(material, terrainFogFamily);
  fogUniforms.bind(FOG_DISABLED);
  return {
    material,
    constantIds: terrainConstantIds,
    update: fog => fogUniforms.bind(fog),
    dispose: () => material.dispose(true, false),
  };
}
