import { BLEND_CONSTANTS, type NamedBlendPair } from "./constants/blendConstants";
import type { BlendFactorPair, FogFamily } from "./constants/blendFactorTypes";
import { FOG_CONSTANTS } from "./constants/fogConstants";
import { readEnumOrdinal, readNumberField, readReferenceField } from "./materialFieldValues";
import { MaterialProgramError, programField, programNode, type MaterialProgram, type MaterialProgramNode } from "./materialProgram";
import { colourModifierClass, finalBlendClass, walkModifierChain } from "./modifierChain";

export type BlendSource = "final-blend" | "shader" | "texture" | "non-blending-root";

export const materialRequiresSortingUntracedReason = "material-requires-sorting-untraced";

export interface ResolvedMaterialBlend {
  readonly status: "resolved";
  readonly source: BlendSource;
  readonly sourceNode: string;
  readonly modeName: string;
  readonly pair: BlendFactorPair;
  readonly colourWrite: boolean;
  readonly depthWrite: boolean;
  readonly depthTest: boolean;
  readonly twoSided: boolean;
  readonly requiresSorting: boolean | null;
  readonly alphaTest: boolean;
  readonly alphaReference: number;
  readonly fogFamily: FogFamily;
  readonly constantIds: readonly string[];
}

export interface UnresolvedMaterialBlend {
  readonly status: "diagnostic";
  readonly sourceNode: string;
  readonly reason: string;
}

export type MaterialBlend = ResolvedMaterialBlend | UnresolvedMaterialBlend;

export interface ParticleDrawStyleBlend {
  readonly drawStyle: number;
  readonly modeName: string;
  readonly pair: BlendFactorPair;
  readonly alphaPair: BlendFactorPair;
  readonly fogFamily: FogFamily;
  readonly constantIds: readonly string[];
}

const shaderClass = "Engine.Shader";
const textureClass = "Engine.Texture";
const invisiblePair: BlendFactorPair = { source: "zero", destination: "one" };

function optionalBoolean(node: MaterialProgramNode, fieldName: string): boolean | null {
  const field = programField(node, fieldName);
  if (field === null || field.value === null) return null;
  if (typeof field.value !== "boolean") throw new MaterialProgramError(`Material blend: ${node.id}.${fieldName} is not a boolean.`);
  return field.value;
}

function writesColour(pair: BlendFactorPair): boolean {
  return !(pair.source === invisiblePair.source && pair.destination === invisiblePair.destination);
}

function diagnostic(sourceNode: string, reason: string): UnresolvedMaterialBlend {
  return { status: "diagnostic", sourceNode, reason };
}

function tableEntry<Entry extends NamedBlendPair>(table: readonly Entry[], ordinal: number): Entry | undefined {
  return table[ordinal];
}

function alphaTestOf(node: MaterialProgramNode): { alphaTest: boolean; alphaReference: number } {
  return { alphaTest: optionalBoolean(node, "AlphaTest") ?? false, alphaReference: readNumberField(node, "AlphaRef") };
}

function finalBlendState(node: MaterialProgramNode, twoSided: boolean, requiresSorting: boolean | null): MaterialBlend {
  const ordinal = readEnumOrdinal(node, "FrameBufferBlending");
  const entry = tableEntry(BLEND_CONSTANTS.finalBlendPairs.runtimeDefault, ordinal);
  const fogFamily = FOG_CONSTANTS.materialFamilies.runtimeDefault.finalBlend[ordinal];
  if (!entry || fogFamily === undefined) return diagnostic(node.id, `material-blend-ordinal-unknown:FrameBufferBlending=${ordinal}`);
  const ruleDepthWrite = ordinal === 0;
  return {
    status: "resolved", source: "final-blend", sourceNode: node.id, modeName: entry.name, pair: entry.pair, colourWrite: writesColour(entry.pair),
    depthWrite: optionalBoolean(node, "ZWrite") ?? ruleDepthWrite, depthTest: optionalBoolean(node, "ZTest") ?? true,
    twoSided, requiresSorting, ...alphaTestOf(node), fogFamily,
    constantIds: [BLEND_CONSTANTS.finalBlendPairs.id, BLEND_CONSTANTS.depthWriteRule.id, FOG_CONSTANTS.materialFamilies.id],
  };
}

function shaderState(node: MaterialProgramNode, twoSided: boolean, requiresSorting: boolean | null): MaterialBlend {
  const ordinal = readEnumOrdinal(node, "OutputBlending");
  const interludeEntry = BLEND_CONSTANTS.outputBlendingInterludePairs.runtimeDefault[ordinal];
  const referenceEntry = tableEntry(BLEND_CONSTANTS.outputBlendingPairs.runtimeDefault, ordinal);
  const fogFamily = FOG_CONSTANTS.materialFamilies.runtimeDefault.outputBlending[ordinal];
  const entry = interludeEntry ?? referenceEntry;
  if (!entry || entry.pair === null || fogFamily === undefined) return diagnostic(node.id, `material-blend-ordinal-unknown:OutputBlending=${ordinal}`);
  const hasOpacity = readReferenceField(node, "Opacity").kind !== "none";
  const normalWithOpacity = ordinal === 0 && hasOpacity;
  const masked = ordinal === 1;
  const pair = normalWithOpacity ? BLEND_CONSTANTS.normalWithOpacityPair.runtimeDefault : entry.pair;
  const authoredAlphaTest = alphaTestOf(node);
  const constantIds: string[] = [interludeEntry ? BLEND_CONSTANTS.outputBlendingInterludePairs.id : BLEND_CONSTANTS.outputBlendingPairs.id,
    BLEND_CONSTANTS.depthWriteRule.id, FOG_CONSTANTS.materialFamilies.id];
  if (normalWithOpacity) constantIds.push(BLEND_CONSTANTS.normalWithOpacityPair.id);
  if (masked) constantIds.push(BLEND_CONSTANTS.maskedAlphaReference.id);
  return {
    status: "resolved", source: "shader", sourceNode: node.id, modeName: entry.name, pair, colourWrite: writesColour(pair),
    depthWrite: (ordinal === 0 && !hasOpacity) || masked, depthTest: true, twoSided, requiresSorting,
    alphaTest: masked || authoredAlphaTest.alphaTest,
    alphaReference: masked ? BLEND_CONSTANTS.maskedAlphaReference.runtimeDefault : authoredAlphaTest.alphaReference,
    fogFamily, constantIds,
  };
}

function textureState(node: MaterialProgramNode, twoSided: boolean, requiresSorting: boolean | null): MaterialBlend {
  const masked = optionalBoolean(node, "bMasked") ?? false;
  const alphaTexture = optionalBoolean(node, "bAlphaTexture") ?? false;
  const pairs = BLEND_CONSTANTS.bareTexturePairs.runtimeDefault;
  const pair = alphaTexture ? pairs.alphaTexture : pairs.opaque;
  return {
    status: "resolved", source: "texture", sourceNode: node.id, modeName: alphaTexture ? "bAlphaTexture" : masked ? "bMasked" : "opaque", pair,
    colourWrite: true, depthWrite: !alphaTexture, depthTest: true, twoSided, requiresSorting,
    alphaTest: masked, alphaReference: masked ? BLEND_CONSTANTS.maskedAlphaReference.runtimeDefault : 0,
    fogFamily: FOG_CONSTANTS.nonBlendingRootFamily.runtimeDefault,
    constantIds: [BLEND_CONSTANTS.bareTexturePairs.id, BLEND_CONSTANTS.maskedAlphaReference.id, FOG_CONSTANTS.nonBlendingRootFamily.id],
  };
}

function nonBlendingRootState(node: MaterialProgramNode, twoSided: boolean, requiresSorting: boolean | null): MaterialBlend {
  const pair = BLEND_CONSTANTS.nonBlendingRoot.runtimeDefault;
  return {
    status: "resolved", source: "non-blending-root", sourceNode: node.id, modeName: node.class, pair, colourWrite: true, depthWrite: true, depthTest: true,
    twoSided, requiresSorting, alphaTest: false, alphaReference: 0, fogFamily: FOG_CONSTANTS.nonBlendingRootFamily.runtimeDefault,
    constantIds: [BLEND_CONSTANTS.nonBlendingRoot.id, FOG_CONSTANTS.nonBlendingRootFamily.id],
  };
}

interface ModifierWalk {
  readonly twoSided: boolean;
  readonly colourModifierSeen: boolean;
  readonly finalBlendSeen: boolean;
}

interface MaterialChain {
  readonly blendNode: MaterialProgramNode;
  readonly terminal: MaterialProgramNode;
  readonly walk: ModifierWalk;
}

const unwrappedWalk: ModifierWalk = { twoSided: false, colourModifierSeen: false, finalBlendSeen: false };

function foldModifierWalk(modifiers: readonly MaterialProgramNode[], initial: ModifierWalk): ModifierWalk {
  return modifiers.reduce((walk, node) => {
    if (node.class === finalBlendClass) return { ...walk, twoSided: optionalBoolean(node, "TwoSided") ?? false, finalBlendSeen: true };
    if (node.class === colourModifierClass) return { ...walk, twoSided: walk.twoSided || optionalBoolean(node, "RenderTwoSided") === true, colourModifierSeen: true };
    return walk;
  }, initial);
}

function materialChainOf(program: MaterialProgram, initial: ModifierWalk): MaterialChain | UnresolvedMaterialBlend {
  const { modifiers, end } = walkModifierChain(program, programNode(program, program.root));
  if (end.kind === "gap") return diagnostic(end.node, end.reason);
  const firstFinalBlend = modifiers.find(node => node.class === finalBlendClass);
  return { blendNode: firstFinalBlend ?? end.node, terminal: end.node, walk: foldModifierWalk(modifiers, initial) };
}

function bareShaderTreatsAsTwoSided({ terminal, walk }: MaterialChain): boolean {
  return terminal.class === shaderClass && !walk.colourModifierSeen && !walk.finalBlendSeen && optionalBoolean(terminal, "TreatAsTwoSided") === true;
}

function chainPassTwoSided(chain: MaterialChain): boolean {
  const { terminal, walk } = chain;
  if (terminal.class === shaderClass) {
    if (walk.colourModifierSeen || walk.finalBlendSeen || bareShaderTreatsAsTwoSided(chain)) return walk.twoSided;
    return optionalBoolean(terminal, "TwoSided") ?? false;
  }
  if (terminal.class === textureClass) return walk.twoSided || (optionalBoolean(terminal, "bTwoSided") ?? false);
  return walk.twoSided;
}

function shaderRequiresSorting(node: MaterialProgramNode): boolean {
  const ordinal = readEnumOrdinal(node, "OutputBlending");
  if (ordinal === 0) return readReferenceField(node, "Opacity").kind !== "none";
  return BLEND_CONSTANTS.shaderSortingOutputBlendings.runtimeDefault.includes(ordinal);
}

function chainRequiresSorting(program: MaterialProgram, { terminal }: MaterialChain): boolean | null {
  if (terminal.id !== program.root) return null;
  if (terminal.class === shaderClass) return shaderRequiresSorting(terminal);
  if (terminal.class === textureClass) return optionalBoolean(terminal, BLEND_CONSTANTS.textureSortingFlag.runtimeDefault) ?? false;
  return null;
}

function isUnresolved(chain: MaterialChain | UnresolvedMaterialBlend): chain is UnresolvedMaterialBlend {
  return "status" in chain;
}

export function blendFactorsForMaterial(program: MaterialProgram): MaterialBlend {
  const chain = materialChainOf(program, unwrappedWalk);
  if (isUnresolved(chain)) return chain;
  const twoSided = chainPassTwoSided(chain), requiresSorting = chainRequiresSorting(program, chain), { blendNode } = chain;
  if (blendNode.class === finalBlendClass) return finalBlendState(blendNode, twoSided, requiresSorting);
  if (blendNode.class === shaderClass) return shaderState(blendNode, twoSided, requiresSorting);
  if (blendNode.class === textureClass) return textureState(blendNode, twoSided, requiresSorting);
  return nonBlendingRootState(blendNode, twoSided, requiresSorting);
}

export function passTwoSidedUnderOuterColourModifier(program: MaterialProgram): boolean {
  const root = programNode(program, program.root);
  const renderTwoSided = root.status === "reviewed" && root.class === textureClass && (optionalBoolean(root, "bTwoSided") ?? false);
  const chain = materialChainOf(program, { twoSided: renderTwoSided, colourModifierSeen: true, finalBlendSeen: false });
  if (isUnresolved(chain)) throw new MaterialProgramError(`Material blend: ${program.root} has no modifier chain to wrap: ${chain.reason}.`);
  return chainPassTwoSided(chain);
}

export function blendFactorsForParticleDrawStyle(drawStyle: number): ParticleDrawStyleBlend {
  const drawStylePair = BLEND_CONSTANTS.particleDrawStylePairs.runtimeDefault[drawStyle];
  const fogFamily = FOG_CONSTANTS.particleFamilies.runtimeDefault[drawStyle];
  if (!Number.isInteger(drawStyle) || !drawStylePair?.pair || fogFamily === undefined) {
    throw new RangeError(`Particle draw style ${drawStyle} has no blend table row.`);
  }
  return {
    drawStyle, modeName: drawStylePair.name, pair: drawStylePair.pair, alphaPair: BLEND_CONSTANTS.particleAlphaPair.runtimeDefault, fogFamily,
    constantIds: [BLEND_CONSTANTS.particleDrawStylePairs.id, BLEND_CONSTANTS.particleAlphaPair.id, FOG_CONSTANTS.particleFamilies.id],
  };
}
