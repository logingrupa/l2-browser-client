import { Constants } from "@babylonjs/core/Engines/constants";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Material } from "@babylonjs/core/Materials/material";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { Scene } from "@babylonjs/core/scene";
import { passCullMode, type DrawCullMode } from "../../../shared/drawCullMode";
import type { ResolvedMaterialBlend } from "../model/blendTable";
import { colourModifierStageScale, type BspColourModifierStage } from "../model/bspColourModifierStage";
import { LIGHTING_CONSTANTS } from "../model/constants/lightingConstants";
import { DIAGNOSTIC_CONSTANTS } from "../model/constants/diagnosticConstants";
import { FOG_DISABLED, type FogState } from "../model/fog";
import { isActorFixedFunctionVertexLighting, isLightmapLighting, isSkinnedVertexLighting, isStaticVertexLighting, type MaterialLighting } from "../model/lighting";
import type { SkinningVertexShaderRegisters } from "../../../environment/model/skinningVertexShaderRegisters";
import type { FixedFunctionActorLights } from "../../../environment/model/fixedFunctionActorLighting";
import { withFirstStageVertexDiffuse } from "../model/firstStageVertexDiffuse";
import type { ColourUnits } from "../model/materialFieldValues";
import {
  colorModifierColourSourceIndices, evaluateMaterialFrame, withColourSourceOverrides, type ColourSourceOverride, type ColourUnitsRgb, type MaterialFrameState,
} from "../model/materialFrame";
import type { CompiledMaterialStagePlan } from "../model/stagePlan";
import { createTexModifierStates, type TexModifierStates } from "../model/texModifierStates";
import { babylonBlendStateForPair, blendFactorPairKey, type BabylonBlendState } from "./blendState";
import { bindFixedFunctionActorLightUniforms } from "./fixedFunctionActorVertexLighting";
import { createFogUniformsBinding } from "./fogUniforms";
import {
  bspAmbientUniformName, buildFragmentChain, colourSourceUniformName, lightmapSamplerName, samplerUniformName, staticMeshAmbientUniformName, sunDiffuseUniformName,
  sunDirectionUniformName, textureCoordinateRowUName, textureCoordinateRowVName, vertexDiffuseUniformName,
} from "./fragmentChain";
import type { LoadedNativeMaterial } from "./loadNativeMaterial";
import { vertexAttributesFor, vertexSourceFor, vertexStageUniforms, vertexStageUniformsFor } from "./nativeMaterialVertexStage";
import { createSamplerTextures, inspectNativeSampler, type NativeSamplerInspection } from "./samplerTextures";
import { sceneTexModifierStates } from "./sceneTexModifierStates";
import { bindSkinnedVertexLightingUniforms } from "./skinnedVertexLighting";

export { particleFragmentChain, type ParticleFragmentChain } from "./particleFragmentChain";
export { selectTextureFrame } from "../model/textureFrames";
export type { LightmapLighting, MaterialLighting, SkinnedVertexLighting, VertexLighting } from "../model/lighting";
export { hardwareLightDiffuseAttributeName, hardwareSunNormalAttributeName, instanceColourAttributeName } from "./fragmentChain";
export { FOG_DISABLED, type CameraZoneFogRecord, type FogState } from "../model/fog";
export { loadNativeMaterial, type LoadedNativeMaterial } from "./loadNativeMaterial";

export interface HardwareSunUniforms {
  readonly direction: readonly [number, number, number];
  readonly diffuse: readonly [number, number, number];
}

export interface NativeMaterialUniforms {
  readonly levelSeconds: number;
  readonly hour: number;
  readonly environmentType: number;
  readonly fog: FogState;
}

export interface BspDrawOptions {
  readonly cull: DrawCullMode;
  readonly colourModifierStage: BspColourModifierStage;
}

export interface NativeMaterialOptions {
  readonly lighting: MaterialLighting;
  readonly bspDraw?: BspDrawOptions;
  readonly firstStageVertexDiffuse?: boolean;
}

export interface BspDrawInspection extends BspDrawOptions {
  readonly ambientRgb: readonly [number, number, number] | null;
}

export interface NativeMaterialBlendInspection extends Omit<ResolvedMaterialBlend, "status"> {
  readonly babylonAlphaMode: string;
}

export interface NativeMaterialInspection {
  readonly materialId: string;
  readonly root: string;
  readonly status: "compiled" | "diagnostic";
  readonly lighting: MaterialLighting;
  readonly lightmapBound: boolean;
  readonly reasons: readonly string[];
  readonly unportedClass: string | null;
  readonly blend: NativeMaterialBlendInspection | null;
  readonly samplerCount: number;
  readonly samplers: readonly NativeSamplerInspection[];
  readonly colourSourceCount: number;
  readonly uniforms: NativeMaterialUniforms | null;
  readonly frame: MaterialFrameState | null;
  readonly bspDraw: BspDrawInspection | null;
  readonly hardwareSun: HardwareSunUniforms | null;
  readonly vertexDiffuse: ColourUnits | null;
}

export interface NativeMaterial {
  readonly material: ShaderMaterial;
  update(uniforms: NativeMaterialUniforms): void;
  bindFrame(frame: MaterialFrameState): void;
  overrideColourSourceRgb(colorModifierNode: string, rgb: ColourUnitsRgb): void;
  overrideColourSourceAlpha(colorModifierNode: string, alpha: number): void;
  setVertexDiffuse(rgba: ColourUnits): void;
  setLightmap(lightmap: BaseTexture): void;
  setStaticMeshAmbient(ambientRgb: readonly [number, number, number]): void;
  setHardwareSun(sun: HardwareSunUniforms): void;
  setSkinnedLighting(registers: SkinningVertexShaderRegisters): void;
  setActorFixedFunctionLights(lights: FixedFunctionActorLights): void;
  setDrawCull(cull: DrawCullMode): void;
  setBspAmbient(ambientRgb: readonly [number, number, number] | null): void;
  setFog(fog: FogState): void;
  inspect(): NativeMaterialInspection;
  dispose(): void;
}

const colourByteScale = 255;
const wrapperAlpha = LIGHTING_CONSTANTS.bspAmbientWrapperAlpha.runtimeDefault / colourByteScale;
const materialDefaultCull: DrawCullMode = "clockwise";

function sunZoneAmbientOf(bspDraw: BspDrawOptions | undefined): boolean {
  return bspDraw?.colourModifierStage.sunZoneAmbient === true;
}

export function applyDrawCullMode(material: Material, cull: DrawCullMode): void {
  material.backFaceCulling = cull !== "none";
  material.cullBackFaces = cull !== "counter-clockwise";
}

const diagnosticColourUniform = "ue2DiagnosticColour";
const diagnosticFragmentSource = [
  "precision highp float;",
  `uniform vec4 ${diagnosticColourUniform};`,
  `void main() { gl_FragColor = ${diagnosticColourUniform}; }`,
].join("\n");

export interface DiagnosticMaterialRecord {
  readonly root: string;
  readonly unportedClass: string | null;
  readonly reasons: readonly string[];
}

export interface DiagnosticMaterialMetadata {
  readonly ue2Diagnostic: DiagnosticMaterialRecord;
}

export interface BspDrawMaterialMetadata {
  readonly ue2BspDraw: NativeMaterial;
}

export function bspDrawNativeMaterialOf(material: Material | null): NativeMaterial | null {
  const metadata: unknown = material?.metadata;
  return typeof metadata === "object" && metadata !== null && "ue2BspDraw" in metadata ? (metadata as BspDrawMaterialMetadata).ue2BspDraw : null;
}

function createDiagnosticMaterial(scene: Scene, loaded: LoadedNativeMaterial, lighting: MaterialLighting, reasons: readonly string[], unportedClass: string | null): NativeMaterial {
  const diagnostic: DiagnosticMaterialRecord = { root: loaded.program.root, unportedClass, reasons: [...reasons] };
  const material = new ShaderMaterial(`UE2 diagnostic: ${diagnostic.root}`, scene, { vertexSource: vertexSourceFor(scene, "unlit"), fragmentSource: diagnosticFragmentSource }, {
    attributes: vertexAttributesFor("unlit"), uniforms: [...vertexStageUniforms, diagnosticColourUniform], samplers: [],
  });
  material.doNotSerialize = true;
  const diagnosticMetadata: DiagnosticMaterialMetadata = { ue2Diagnostic: diagnostic };
  material.metadata = diagnosticMetadata;
  material.setColor4(diagnosticColourUniform, new Color4(...DIAGNOSTIC_CONSTANTS.magenta.runtimeDefault));
  let lastUniforms: NativeMaterialUniforms | null = null;
  return {
    material,
    update: uniforms => { lastUniforms = uniforms; },
    bindFrame: () => {
      throw new Error(`UE2 diagnostic material ${diagnostic.root} has no material frame.`);
    },
    overrideColourSourceRgb: colorModifierNode => {
      throw new Error(`UE2 diagnostic material ${diagnostic.root} has no ColorModifier colour source ${colorModifierNode}.`);
    },
    overrideColourSourceAlpha: colorModifierNode => {
      throw new Error(`UE2 diagnostic material ${diagnostic.root} has no ColorModifier colour source ${colorModifierNode}.`);
    },
    setVertexDiffuse: () => {},
    setLightmap: () => {},
    setStaticMeshAmbient: () => {},
    setHardwareSun: () => {},
    setSkinnedLighting: () => {},
    setActorFixedFunctionLights: () => {},
    setDrawCull: () => {},
    setBspAmbient: () => {},
    setFog: () => {},
    inspect: () => ({ materialId: loaded.materialId, root: diagnostic.root, status: "diagnostic", lighting, lightmapBound: false, reasons: [...diagnostic.reasons],
      unportedClass: diagnostic.unportedClass, blend: null, samplerCount: 0, samplers: [], colourSourceCount: 0, uniforms: lastUniforms, frame: null, bspDraw: null,
      hardwareSun: null, vertexDiffuse: null }),
    dispose: () => material.dispose(true, false),
  };
}

function applyBlendState(material: ShaderMaterial, blend: ResolvedMaterialBlend, babylonBlend: BabylonBlendState, drawCull: DrawCullMode): void {
  material.alphaMode = babylonBlend.alphaMode;
  material.disableColorWrite = !babylonBlend.colourWrite;
  const blends = babylonBlend.alphaMode !== Constants.ALPHA_DISABLE;
  material.transparencyMode = blends && blend.alphaTest ? Material.MATERIAL_ALPHATESTANDBLEND : blends ? Material.MATERIAL_ALPHABLEND
    : blend.alphaTest ? Material.MATERIAL_ALPHATEST : Material.MATERIAL_OPAQUE;
  material.disableDepthWrite = !blend.depthWrite;
  material.forceDepthWrite = blends && blend.depthWrite;
  material.depthFunction = blend.depthTest ? Constants.LEQUAL : Constants.ALWAYS;
  applyDrawCullMode(material, drawCull);
}

interface FrameUniformValues {
  readonly textureCoordinateRowsU: readonly Vector3[];
  readonly textureCoordinateRowsV: readonly Vector3[];
  readonly colourSources: readonly Color4[];
}

function createFrameUniformValues(plan: CompiledMaterialStagePlan): FrameUniformValues {
  return { textureCoordinateRowsU: plan.samplers.map(() => new Vector3()), textureCoordinateRowsV: plan.samplers.map(() => new Vector3()),
    colourSources: plan.colourSources.map(() => new Color4()) };
}

function bindFrameUniforms(material: ShaderMaterial, textures: readonly (readonly BaseTexture[])[], values: FrameUniformValues, frame: MaterialFrameState): void {
  textures.forEach((frames, samplerIndex) => {
    const matrix = frame.samplerMatrices[samplerIndex]!;
    material.setTexture(samplerUniformName(samplerIndex), frames[frame.samplerFrameIndices[samplerIndex]!]!);
    material.setVector3(textureCoordinateRowUName(samplerIndex), values.textureCoordinateRowsU[samplerIndex]!.set(matrix[0], matrix[1], matrix[2]));
    material.setVector3(textureCoordinateRowVName(samplerIndex), values.textureCoordinateRowsV[samplerIndex]!.set(matrix[3], matrix[4], matrix[5]));
  });
  frame.colourSourceValues.forEach((colour, colourSourceIndex) =>
    material.setColor4(colourSourceUniformName(colourSourceIndex), values.colourSources[colourSourceIndex]!.set(colour[0], colour[1], colour[2], colour[3])));
}

const firstStageVertexDiffuseDefault: ColourUnits = [1, 1, 1, 1];

function createCompiledMaterial(scene: Scene, loaded: LoadedNativeMaterial, plan: CompiledMaterialStagePlan, texModifierStates: TexModifierStates, lighting: MaterialLighting,
  bspDraw: BspDrawOptions | undefined, firstStageVertexDiffuse: boolean): NativeMaterial {
  const babylonBlend = babylonBlendStateForPair(plan.blend.pair);
  if (!babylonBlend) return createDiagnosticMaterial(scene, loaded, lighting, [`babylon-blend-pair-unavailable:${blendFactorPairKey(plan.blend.pair)}`], null);
  const initialFrame = evaluateMaterialFrame(loaded.program, plan, 0, createTexModifierStates(texModifierStates.randomSource));
  if (initialFrame.status === "unported") return createDiagnosticMaterial(scene, loaded, lighting, [initialFrame.reason], null);
  const sunZoneAmbient = sunZoneAmbientOf(bspDraw);
  const vertexDiffusePlacement = firstStageVertexDiffuse ? withFirstStageVertexDiffuse(plan.expression) : null;
  if (vertexDiffusePlacement?.status === "unported") return createDiagnosticMaterial(scene, loaded, lighting, [vertexDiffusePlacement.reason], null);
  const chainPlan = vertexDiffusePlacement === null ? plan : { ...plan, expression: vertexDiffusePlacement.expression };
  const chain = buildFragmentChain(chainPlan, lighting, bspDraw?.colourModifierStage ?? null);
  const { textures, gapReasons: textureGapReasons } = createSamplerTextures(scene, loaded, plan);
  const material = new ShaderMaterial(`UE2 material: ${plan.root}`, scene, { vertexSource: vertexSourceFor(scene, lighting), fragmentSource: chain.fragmentSource }, {
    attributes: vertexAttributesFor(lighting), uniforms: [...vertexStageUniformsFor(lighting), ...chain.uniforms], samplers: [...chain.samplers],
    needAlphaBlending: babylonBlend.alphaMode !== Constants.ALPHA_DISABLE, needAlphaTesting: plan.blend.alphaTest,
  });
  material.doNotSerialize = true;
  let drawCull = bspDraw?.cull ?? passCullMode(materialDefaultCull, plan.blend.twoSided);
  applyBlendState(material, plan.blend, babylonBlend, drawCull);
  const frameUniformValues = createFrameUniformValues(plan);
  bindFrameUniforms(material, textures, frameUniformValues, initialFrame);
  const skinnedLightUniforms = isSkinnedVertexLighting(lighting) ? bindSkinnedVertexLightingUniforms(material) : null;
  const fixedFunctionLightUniforms = isActorFixedFunctionVertexLighting(lighting) ? bindFixedFunctionActorLightUniforms(material) : null;
  const fogUniforms = createFogUniformsBinding(material, plan.blend.fogFamily);
  fogUniforms.bind(FOG_DISABLED);
  let lastUniforms: NativeMaterialUniforms | null = null;
  let lastFrame: MaterialFrameState = initialFrame;
  let lightmapBound = false;
  let bspAmbientRgb: readonly [number, number, number] | null = null, hardwareSun: HardwareSunUniforms | null = null;
  let vertexDiffuse: ColourUnits | null = null;
  const writeVertexDiffuse = (rgba: ColourUnits) => {
    material.setColor4(vertexDiffuseUniformName, new Color4(rgba[0], rgba[1], rgba[2], rgba[3]));
    vertexDiffuse = rgba;
  };
  if (vertexDiffusePlacement !== null) writeVertexDiffuse(firstStageVertexDiffuseDefault);
  const stageIdentity = bspDraw === undefined ? 1 : 1 / colourModifierStageScale[bspDraw.colourModifierStage.modulation];
  const writeBspAmbient = (ambientRgb: readonly [number, number, number] | null) => {
    const [red, green, blue] = ambientRgb === null ? [stageIdentity, stageIdentity, stageIdentity] : ambientRgb.map(channel => channel / colourByteScale);
    material.setColor4(bspAmbientUniformName, new Color4(red, green, blue, wrapperAlpha));
  };
  if (sunZoneAmbient) writeBspAmbient(null);
  const overrideByColourSourceIndex = new Map<number, ColourSourceOverride>();
  const overrideColourSource = (colorModifierNode: string, override: (current: ColourSourceOverride) => ColourSourceOverride) => {
    const indices = colorModifierColourSourceIndices(plan, colorModifierNode);
    if (indices.length === 0) throw new Error(`UE2 material ${plan.root} has no ColorModifier colour source ${colorModifierNode}.`);
    for (const index of indices) overrideByColourSourceIndex.set(index, override(overrideByColourSourceIndex.get(index) ?? { rgb: null, alpha: null }));
  };
  const { status: _status, ...blendRecord } = plan.blend;
  const bindFrame = (evaluated: MaterialFrameState) => {
    const frame = withColourSourceOverrides(evaluated, overrideByColourSourceIndex);
    bindFrameUniforms(material, textures, frameUniformValues, frame);
    lastFrame = frame;
  };
  const nativeMaterial: NativeMaterial = {
    material,
    update: uniforms => {
      fogUniforms.bind(uniforms.fog);
      const evaluated = evaluateMaterialFrame(loaded.program, plan, uniforms.levelSeconds, texModifierStates);
      if (evaluated.status === "unported") throw new Error(`UE2 material ${plan.root}: ${evaluated.reason} appeared after creation.`);
      bindFrame(evaluated);
      lastUniforms = uniforms;
    },
    bindFrame,
    overrideColourSourceRgb: (colorModifierNode, rgb) => overrideColourSource(colorModifierNode, current => ({ ...current, rgb })),
    overrideColourSourceAlpha: (colorModifierNode, alpha) => overrideColourSource(colorModifierNode, current => ({ ...current, alpha })),
    setVertexDiffuse: rgba => {
      if (vertexDiffusePlacement === null) throw new Error(`UE2 material ${plan.root} was built without a first-stage vertex diffuse.`);
      writeVertexDiffuse(rgba);
    },
    setLightmap: lightmap => {
      if (!isLightmapLighting(lighting)) throw new Error(`UE2 material ${plan.root} was built ${lighting} and takes no lightmap.`);
      material.setTexture(lightmapSamplerName, lightmap);
      lightmapBound = true;
    },
    setStaticMeshAmbient: ambientRgb => {
      if (!isStaticVertexLighting(lighting)) throw new Error(`UE2 material ${plan.root} was built ${lighting} and takes no static mesh ambient.`);
      material.setColor4(staticMeshAmbientUniformName, new Color4(ambientRgb[0], ambientRgb[1], ambientRgb[2], 1));
    },
    setHardwareSun: sun => {
      if (!isStaticVertexLighting(lighting)) throw new Error(`UE2 material ${plan.root} was built ${lighting} and takes no hardware sun.`);
      material.setVector3(sunDirectionUniformName, new Vector3(...sun.direction));
      material.setVector3(sunDiffuseUniformName, new Vector3(...sun.diffuse));
      hardwareSun = sun;
    },
    setSkinnedLighting: registers => {
      if (skinnedLightUniforms === null) throw new Error(`UE2 material ${plan.root} was built ${lighting} and takes no skinned actor lighting.`);
      skinnedLightUniforms.write(registers);
    },
    setActorFixedFunctionLights: lights => {
      if (fixedFunctionLightUniforms === null) throw new Error(`UE2 material ${plan.root} was built ${lighting} and takes no fixed-function actor lights.`);
      fixedFunctionLightUniforms.write(lights);
    },
    setDrawCull: cull => {
      applyDrawCullMode(material, cull);
      drawCull = cull;
    },
    setBspAmbient: ambientRgb => {
      if (!sunZoneAmbient) throw new Error(`UE2 material ${plan.root} draws no sun-zone ambient stage.`);
      writeBspAmbient(ambientRgb);
      bspAmbientRgb = ambientRgb;
    },
    setFog: fog => fogUniforms.bind(fog),
    inspect: () => ({
      materialId: loaded.materialId, root: plan.root, status: "compiled", lighting, lightmapBound, reasons: [...textureGapReasons], unportedClass: null,
      blend: { ...blendRecord, babylonAlphaMode: babylonBlend.alphaModeName }, samplerCount: plan.samplers.length,
      samplers: textures.flat().map(inspectNativeSampler), colourSourceCount: plan.colourSources.length, uniforms: lastUniforms, frame: lastFrame,
      bspDraw: bspDraw === undefined ? null : { cull: drawCull, colourModifierStage: bspDraw.colourModifierStage, ambientRgb: bspAmbientRgb },
      hardwareSun, vertexDiffuse,
    }),
    dispose: () => {
      material.dispose(true, false);
      for (const frames of textures) for (const texture of frames) texture.dispose();
    },
  };
  if (bspDraw !== undefined) {
    const metadata: BspDrawMaterialMetadata = { ue2BspDraw: nativeMaterial };
    material.metadata = metadata;
  }
  return nativeMaterial;
}

export function createNativeMaterial(scene: Scene, loaded: LoadedNativeMaterial, options: NativeMaterialOptions): NativeMaterial {
  if (loaded.plan.status === "diagnostic") return createDiagnosticMaterial(scene, loaded, options.lighting, loaded.plan.reasons, loaded.plan.unportedClass);
  return createCompiledMaterial(scene, loaded, loaded.plan, sceneTexModifierStates(scene), options.lighting, options.bspDraw,
    options.firstStageVertexDiffuse === true);
}
