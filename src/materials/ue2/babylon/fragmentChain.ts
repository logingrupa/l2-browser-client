import { COMBINER_CONSTANTS } from "../model/constants/combinerConstants";
import { LIGHTING_CONSTANTS } from "../model/constants/lightingConstants";
import { TERRAIN_LAYER_CONSTANTS } from "../model/constants/terrainLayerConstants";
import { TEXTURE_SAMPLING_CONSTANTS } from "../model/constants/textureSamplingConstants";
import { colourModifierStageScale, type BspColourModifierStage } from "../model/bspColourModifierStage";
import { hasLitDiffuseVarying, isLightmapLighting, type MaterialLighting } from "../model/lighting";
import type { ColourExpression, CompiledMaterialStagePlan } from "../model/stagePlan";
import { terrainCompositeStep, terrainStoredBytesColour, type TerrainCompositeNamedValue, type TerrainCompositeOperations } from "../model/terrainLayerCompositeStep";
import type { TerrainLayerLighting } from "./terrainLayerLighting";

export interface FragmentChainSource {
  readonly fragmentSource: string;
  readonly uniforms: readonly string[];
  readonly samplers: readonly string[];
}

export const samplerUniformName = (samplerIndex: number) => `ue2Sampler${samplerIndex}`;
export const textureCoordinateRowUName = (samplerIndex: number) => `ue2CoordinateRowU${samplerIndex}`;
export const textureCoordinateRowVName = (samplerIndex: number) => `ue2CoordinateRowV${samplerIndex}`;
export const colourSourceUniformName = (colourSourceIndex: number) => `ue2Colour${colourSourceIndex}`;
export const fogUniformNames = { range: "ue2FogRange", colour: "ue2FogColour" } as const;

export function fogFactorExpression(viewDepth: string): string {
  const range = fogUniformNames.range;
  return `${range}.z > 0.5 ? clamp((${viewDepth} - ${range}.x) / max(${range}.y - ${range}.x, 0.000001), 0.0, 1.0) : 0.0`;
}

export function foggedColourExpression(colour: string, alpha: string, fogFactor: string): string {
  return `vec4(mix(clamp(${colour}, 0.0, 1.0), ${fogUniformNames.colour}.rgb, ${fogFactor}), clamp(${alpha}, 0.0, 1.0))`;
}
export const lightmapSamplerName = "ue2Lightmap";
export const lightmapCoordinatesVaryingName = "ue2LightmapCoordinates";
export const instanceColourAttributeName = "ue2InstanceColour";
export const hardwareLightDiffuseAttributeName = "ue2HardwareLightDiffuse";
export const hardwareSunNormalAttributeName = "ue2HardwareSunNormal";
export const sunDirectionUniformName = "ue2SunDirection";
export const sunDiffuseUniformName = "ue2SunDiffuse";
export const staticMeshAmbientUniformName = "ue2StaticMeshAmbient";
export const litDiffuseVaryingName = "ue2LitDiffuse";
export const bspAmbientUniformName = "ue2BspAmbient";
export const vertexDiffuseUniformName = "ue2VertexDiffuse";

const maskChannelSwizzle = { red: "r", green: "g", blue: "b", alpha: "a" } as const;
const glslFloat = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);
const nativeTextureMipBias = glslFloat(TEXTURE_SAMPLING_CONSTANTS.mipBias.runtimeDefault);
const terrainLayerMipBias = glslFloat(TERRAIN_LAYER_CONSTANTS.layerSampler.runtimeDefault.mipBias);

interface ChainBuilder {
  readonly statements: string[];
  nextVariable: number;
  vertexDiffuseEmitted: boolean;
}

function declare(builder: ChainBuilder, expression: string): string {
  const name = `ue2Value${builder.nextVariable++}`;
  builder.statements.push(`vec4 ${name} = ${expression};`);
  return name;
}

function routedMaskAlpha(mask: string, maskAlphaComplemented: boolean): string {
  const channel = maskChannelSwizzle[COMBINER_CONSTANTS.maskChannel.runtimeDefault];
  return maskAlphaComplemented ? `(1.0 - ${mask}.${channel})` : `${mask}.${channel}`;
}

function declareComplementedAlpha(builder: ChainBuilder, material: string): string {
  return declare(builder, `vec4(${material}.rgb, 1.0 - ${material}.a)`);
}

interface EmittedCombiner {
  readonly combineOperation: number;
  readonly alphaOperation: number;
  readonly material1: string;
  readonly material2: string;
  readonly firstEmitted: string;
  readonly preparedAlpha: string;
  readonly modulateMultiplier: number;
}

function combinerColour(combiner: EmittedCombiner): string {
  const { material1, material2, preparedAlpha } = combiner;
  switch (combiner.combineOperation) {
    case 0: return `${material1}.rgb`;
    case 1: return `${material2}.rgb`;
    case 2: return `${material1}.rgb * ${material2}.rgb * ${glslFloat(combiner.modulateMultiplier)}`;
    case 3: return `${material1}.rgb + ${material2}.rgb`;
    case 4: return `${material2}.rgb - ${material1}.rgb`;
    case 5: return `${material2}.rgb * ${preparedAlpha} + ${material1}.rgb * (1.0 - ${preparedAlpha})`;
    case 6: return COMBINER_CONSTANTS.modulateAlphaAddColourCap.runtimeDefault ? `${material2}.rgb + ${material2}.a * ${material1}.rgb` : `${material1}.rgb + ${material2}.rgb`;
    case 7: return `${combiner.firstEmitted}.rgb`;
    default: throw new RangeError(`Combiner colour operation ${combiner.combineOperation} has no fragment rule.`);
  }
}

function combinerAlpha(combiner: EmittedCombiner): string {
  const { material1, material2 } = combiner;
  switch (combiner.alphaOperation) {
    case 0: return combiner.preparedAlpha;
    case 1: return `${material1}.a * ${material2}.a`;
    case 2: return `${material1}.a + ${material2}.a`;
    case 3: return `${material1}.a`;
    case 4: return `${material2}.a`;
    default: throw new RangeError(`Combiner alpha operation ${combiner.alphaOperation} has no fragment rule.`);
  }
}

function emitCombiner(builder: ChainBuilder, expression: Extract<ColourExpression, { kind: "combiner" }>): string {
  const material1Value = emitExpression(builder, expression.material1, true);
  const material2Value = emitExpression(builder, expression.material2, true);
  const material1 = expression.alphaComplementedMaterial === "material1" ? declareComplementedAlpha(builder, material1Value) : material1Value;
  const material2 = expression.alphaComplementedMaterial === "material2" ? declareComplementedAlpha(builder, material2Value) : material2Value;
  const firstEmitted = expression.firstEmittedMaterial === "material2" ? material2 : material1;
  const mask = expression.mask ? emitExpression(builder, expression.mask, true) : null;
  const combiner: EmittedCombiner = {
    combineOperation: expression.colourOperation,
    alphaOperation: expression.alphaOperation,
    material1,
    material2,
    firstEmitted,
    preparedAlpha: mask === null ? `${firstEmitted}.a` : routedMaskAlpha(mask, expression.maskAlphaComplemented),
    modulateMultiplier: expression.colourMultiplier,
  };
  const [resultMinimum, resultMaximum] = COMBINER_CONSTANTS.resultClamp.runtimeDefault;
  return declare(builder, `clamp(vec4(${combinerColour(combiner)}, ${combinerAlpha(combiner)}), ${glslFloat(resultMinimum)}, ${glslFloat(resultMaximum)})`);
}

function emitShader(builder: ChainBuilder, expression: Extract<ColourExpression, { kind: "shader" }>, usesDiffuseAlpha: boolean): string {
  const diffuse = emitExpression(builder, expression.diffuse, usesDiffuseAlpha);
  const opacity = expression.opacity ? emitExpression(builder, expression.opacity, true) : null;
  const alpha = opacity ? `${opacity}.a` : usesDiffuseAlpha ? `${diffuse}.a` : "1.0";
  let shaded = declare(builder, `vec4(${diffuse}.rgb, ${alpha})`);
  if (expression.specular) {
    const specular = emitExpression(builder, expression.specular, false);
    const specularMask = expression.specularityMask ? `${emitExpression(builder, expression.specularityMask, true)}.a` : "1.0";
    shaded = declare(builder, `vec4(${shaded}.rgb + ${specularMask} * ${specular}.rgb, ${shaded}.a)`);
  } else if (expression.selfIllumination && expression.selfIlluminationMask) {
    const selfIllumination = emitExpression(builder, expression.selfIllumination, false);
    const selfIlluminationMask = emitExpression(builder, expression.selfIlluminationMask, true);
    shaded = declare(builder, `vec4(mix(${shaded}.rgb, ${selfIllumination}.rgb, ${selfIlluminationMask}.a), ${selfIlluminationMask}.a)`);
  }
  return shaded;
}

function emitExpression(builder: ChainBuilder, expression: ColourExpression, usesDiffuseAlpha: boolean): string {
  switch (expression.kind) {
    case "white": return declare(builder, "vec4(1.0)");
    case "colour-source": return declare(builder, colourSourceUniformName(expression.colourSourceIndex));
    case "texture": {
      const index = expression.samplerIndex;
      const coordinates = `vec2(dot(${textureCoordinateRowUName(index)}, vec3(ue2TextureCoordinates, 1.0)), dot(${textureCoordinateRowVName(index)}, vec3(ue2TextureCoordinates, 1.0)))`;
      return declare(builder, `texture2D(${samplerUniformName(index)}, ${coordinates}, ${nativeTextureMipBias})`);
    }
    case "modulate": return emitModulate(builder, expression, usesDiffuseAlpha);
    case "vertex-diffuse": {
      const input = emitExpression(builder, expression.input, usesDiffuseAlpha);
      builder.vertexDiffuseEmitted = true;
      return declare(builder, `${input} * ${vertexDiffuseUniformName}`);
    }
    case "combiner": return emitCombiner(builder, expression);
    case "shader": return emitShader(builder, expression, usesDiffuseAlpha);
  }
}

function emitModulate(builder: ChainBuilder, expression: Extract<ColourExpression, { kind: "modulate" }>, usesDiffuseAlpha: boolean): string {
  const input = emitExpression(builder, expression.input, usesDiffuseAlpha);
  const colour = colourSourceUniformName(expression.colourSourceIndex);
  return declare(builder, `vec4(${input}.rgb * ${colour}.rgb, ${input}.a * ${colour}.a)`);
}

function emitBspStages(builder: ChainBuilder, expression: ColourExpression, usesDiffuseAlpha: boolean, lighting: MaterialLighting,
  bspStage: BspColourModifierStage): string {
  const authoredColourModifier = expression.kind === "modulate";
  const base = emitExpression(builder, authoredColourModifier ? expression.input : expression, usesDiffuseAlpha);
  const stageColour = authoredColourModifier ? colourSourceUniformName(expression.colourSourceIndex) : bspStage.sunZoneAmbient ? bspAmbientUniformName : null;
  if (stageColour === null) return declare(builder, `vec4(${litColour(base, lighting)}, ${base}.a)`);
  const scale = glslFloat(colourModifierStageScale[bspStage.modulation]);
  return declare(builder, `vec4(clamp(clamp(${litColour(base, lighting)}, 0.0, 1.0) * ${stageColour}.rgb * ${scale}, 0.0, 1.0), ${base}.a * ${stageColour}.a)`);
}

const lightmapOperationScale = {
  "lightmap-modulate": LIGHTING_CONSTANTS.lightmapModulateScale.runtimeDefault,
  "lightmap-modulate2x": LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault,
} as const;

function litColour(result: string, lighting: MaterialLighting): string {
  if (hasLitDiffuseVarying(lighting)) return `${result}.rgb * ${glslFloat(LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault)} * ${litDiffuseVaryingName}`;
  if (!isLightmapLighting(lighting)) return `${result}.rgb`;
  return `${result}.rgb * ${glslFloat(lightmapOperationScale[lighting])} * texture2D(${lightmapSamplerName}, ${lightmapCoordinatesVaryingName}, ${nativeTextureMipBias}).rgb`;
}

export const terrainLayerSamplerName = (layerPosition: number) => `ue2TerrainLayer${layerPosition}`;
export const terrainLayerRowUName = (layerPosition: number) => `ue2TerrainLayerRowU${layerPosition}`;
export const terrainLayerRowVName = (layerPosition: number) => `ue2TerrainLayerRowV${layerPosition}`;
export const terrainMaskSamplerName = (maskTexture: number) => `ue2TerrainMask${maskTexture}`;
export const terrainNativePositionVaryingName = "ue2TerrainNativePosition";
export const terrainMaskCoordinatesVaryingName = "ue2TerrainMaskCoordinates";

const terrainCompositeGlslTypes: Readonly<Record<TerrainCompositeNamedValue, "float" | "vec3">> = {
  Drawn: "float", Weight: "float", SourceBytes: "vec3", WeightByte: "float",
};

function terrainGlslOperations(layerPosition: number, statements: string[]): TerrainCompositeOperations<string> {
  return {
    constant: glslFloat,
    layerBit: (quadBits, authoredIndex) => `mod(floor(${quadBits} / ${glslFloat(2 ** authoredIndex)}), 2.0)`,
    add: (left, right) => `(${left} + ${right})`,
    subtract: (left, right) => `(${left} - ${right})`,
    multiply: (left, right) => `${left} * ${right}`,
    divide: (numerator, denominator) => `${numerator} / ${denominator}`,
    floor: value => `floor(${value})`,
    maximum: (left, right) => `max(${left}, ${right})`,
    name: (role, value) => {
      const variable = `ue2Terrain${role}${layerPosition}`;
      statements.push(`  ${terrainCompositeGlslTypes[role]} ${variable} = ${value};`);
      return variable;
    },
  };
}

export interface TerrainLayerWeightSource {
  readonly maskTexture: number;
  readonly channel: keyof typeof maskChannelSwizzle;
}

export function buildTerrainLayerFragmentChain(composite: {
  readonly positions: readonly { readonly authoredIndex: number; readonly weight: TerrainLayerWeightSource | null; readonly diffuseIsTransparent: boolean }[];
  readonly maskTextureCount: number;
  readonly quadBits: { readonly low: TerrainLayerWeightSource; readonly high: TerrainLayerWeightSource | null; readonly gridVaryingName: string };
  readonly quadGridSize: readonly [number, number];
}, lighting: TerrainLayerLighting): FragmentChainSource {
  const unormByteMaximum = 255;
  const quadBitsHighByteScale = 256;
  const isLit = lighting === "vertex-diffuse-modulate2x";
  const modulate2xScale = glslFloat(LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault);
  const nativePoint = `vec4(${terrainNativePositionVaryingName}, 1.0)`;
  const layerPositions = composite.positions.map((_, layerPosition) => layerPosition);
  const maskSamplers = Array.from({ length: composite.maskTextureCount }, (_, maskTexture) => terrainMaskSamplerName(maskTexture));
  const samplers = [...layerPositions.map(terrainLayerSamplerName), ...maskSamplers];
  const rows = layerPositions.flatMap(layerPosition => [terrainLayerRowUName(layerPosition), terrainLayerRowVName(layerPosition)]);
  const { low, high, gridVaryingName } = composite.quadBits;
  const quadBitsTextures = [...new Set([low.maskTexture, ...(high === null ? [] : [high.maskTexture])])];
  const quadBitsTexelName = (maskTexture: number) => `ue2TerrainQuadBitsTexel${maskTexture}`;
  const quadBitsByte = (source: TerrainLayerWeightSource) =>
    `floor(${quadBitsTexelName(source.maskTexture)}.${maskChannelSwizzle[source.channel]} * ${glslFloat(unormByteMaximum)} + 0.5)`;
  const [gridWidth, gridHeight] = composite.quadGridSize;
  const quadBitsStatements = [
    `  ivec2 ue2TerrainQuad = ivec2(clamp(floor(${gridVaryingName}), vec2(0.0), vec2(${glslFloat(gridWidth - 1)}, ${glslFloat(gridHeight - 1)})));`,
    ...quadBitsTextures.map(maskTexture => `  vec4 ${quadBitsTexelName(maskTexture)} = texelFetch(${terrainMaskSamplerName(maskTexture)}, ue2TerrainQuad, 0);`),
    `  float ue2TerrainQuadBits = ${quadBitsByte(low)}${high === null ? "" : ` + ${glslFloat(quadBitsHighByteScale)} * ${quadBitsByte(high)}`};`,
  ];
  const passStatements = composite.positions.flatMap((position, layerPosition) => {
    const diffuse = `ue2TerrainDiffuse${layerPosition}`;
    const coordinates = `vec2(dot(${nativePoint}, ${terrainLayerRowUName(layerPosition)}), dot(${nativePoint}, ${terrainLayerRowVName(layerPosition)}))`;
    const passColour = isLit ? `clamp(${diffuse}.rgb * ${modulate2xScale} * ${litDiffuseVaryingName}, 0.0, 1.0)` : `${diffuse}.rgb`;
    const maskAlpha = position.weight === null ? null
      : `texture2D(${terrainMaskSamplerName(position.weight.maskTexture)}, ${terrainMaskCoordinatesVaryingName}, ${terrainLayerMipBias}).${maskChannelSwizzle[position.weight.channel]}`
        + (position.diffuseIsTransparent ? ` * ${diffuse}.a` : "");
    const statements = [`  vec4 ${diffuse} = texture2D(${terrainLayerSamplerName(layerPosition)}, ${coordinates}, ${terrainLayerMipBias});`];
    const step = terrainCompositeStep(terrainGlslOperations(layerPosition, statements),
      { quadBits: "ue2TerrainQuadBits", authoredIndex: position.authoredIndex, maskAlpha, passColour, storedBytes: "ue2TerrainStoredBytes", based: "ue2TerrainBased" });
    return [...statements, `  ue2TerrainStoredBytes = ${step.storedBytes};`, `  ue2TerrainBased = ${step.based};`];
  });
  const fragmentSource = [
    "precision highp float;",
    `varying vec3 ${terrainNativePositionVaryingName};`,
    `varying vec2 ${terrainMaskCoordinatesVaryingName};`,
    `varying vec2 ${gridVaryingName};`,
    "varying float ue2ViewDepth;",
    ...(isLit ? [`varying vec3 ${litDiffuseVaryingName};`] : []),
    ...samplers.map(name => `uniform sampler2D ${name};`),
    ...rows.map(name => `uniform vec4 ${name};`),
    `uniform vec4 ${fogUniformNames.range};`,
    `uniform vec4 ${fogUniformNames.colour};`,
    "void main() {",
    ...quadBitsStatements,
    "  vec3 ue2TerrainStoredBytes = vec3(0.0);",
    "  float ue2TerrainBased = 0.0;",
    ...passStatements,
    `  float ue2FogFactor = ${fogFactorExpression("ue2ViewDepth")};`,
    `  gl_FragColor = ${foggedColourExpression(terrainStoredBytesColour(terrainGlslOperations(composite.positions.length, []), "ue2TerrainStoredBytes"), "1.0", "ue2FogFactor")};`,
    "}",
  ].join("\n");
  return { fragmentSource, uniforms: [...rows, fogUniformNames.range, fogUniformNames.colour], samplers };
}

export function buildFragmentChain(plan: CompiledMaterialStagePlan, lighting: MaterialLighting, bspStage: BspColourModifierStage | null): FragmentChainSource {
  const builder: ChainBuilder = { statements: [], nextVariable: 0, vertexDiffuseEmitted: false };
  const blend = plan.blend;
  const usesSourceAlpha = blend.alphaTest || [blend.pair.source, blend.pair.destination].some(factor => factor === "source-alpha" || factor === "inverse-source-alpha");
  const staged = bspStage === null ? null : emitBspStages(builder, plan.expression, usesSourceAlpha, lighting, bspStage);
  const result = staged ?? emitExpression(builder, plan.expression, usesSourceAlpha);
  const samplers = [...plan.samplers.map((_, index) => samplerUniformName(index)), ...(isLightmapLighting(lighting) ? [lightmapSamplerName] : [])];
  const coordinateRows = plan.samplers.flatMap((_, index) => [textureCoordinateRowUName(index), textureCoordinateRowVName(index)]);
  const sunZoneAmbient = bspStage?.sunZoneAmbient === true;
  const colourUniforms = [...plan.colourSources.map((_, index) => colourSourceUniformName(index)), ...(sunZoneAmbient ? [bspAmbientUniformName] : []),
    ...(builder.vertexDiffuseEmitted ? [vertexDiffuseUniformName] : [])];
  const alphaTest = blend.alphaTest ? `if (${result}.a < ${glslFloat(blend.alphaReference / 255)}) { discard; }` : "";
  const fragmentSource = [
    "precision highp float;",
    "varying vec2 ue2TextureCoordinates;",
    "varying float ue2ViewDepth;",
    ...(isLightmapLighting(lighting) ? [`varying vec2 ${lightmapCoordinatesVaryingName};`] : []),
    ...(hasLitDiffuseVarying(lighting) ? [`varying vec3 ${litDiffuseVaryingName};`] : []),
    ...samplers.map(name => `uniform sampler2D ${name};`),
    ...coordinateRows.map(name => `uniform vec3 ${name};`),
    ...colourUniforms.map(name => `uniform vec4 ${name};`),
    `uniform vec4 ${fogUniformNames.range};`,
    `uniform vec4 ${fogUniformNames.colour};`,
    "void main() {",
    ...builder.statements.map(statement => `  ${statement}`),
    `  ${alphaTest}`,
    `  float ue2FogFactor = ${fogFactorExpression("ue2ViewDepth")};`,
    `  gl_FragColor = ${foggedColourExpression(staged === null ? litColour(result, lighting) : `${staged}.rgb`, `${result}.a`, "ue2FogFactor")};`,
    "}",
  ].join("\n");
  return { fragmentSource, uniforms: [...coordinateRows, ...colourUniforms, fogUniformNames.range, fogUniformNames.colour], samplers };
}
