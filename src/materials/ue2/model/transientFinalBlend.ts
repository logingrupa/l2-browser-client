import { confirmedInterludeConstantRow, type ReferenceConstantRow } from "../../../shared/referenceConstant";
import { BLEND_CONSTANTS } from "./constants/blendConstants";
import {
  MaterialProgramError, type MaterialFieldProvenance, type MaterialFieldValue, type MaterialProgram, type MaterialProgramField, type MaterialProgramNode,
} from "./materialProgram";
import { colourModifierClass, finalBlendClass } from "./modifierChain";

export const waterReflectionRouteOptionPendingReason = "water-reflection-route-option-pending";

export interface TransientFinalBlendState {
  readonly wrapperNode: string;
  readonly mode: number;
  readonly flags: number;
  readonly alphaRef: number | null;
}

export interface TransientColourModifierState {
  readonly wrapperNode: string;
  readonly classDefaultColour: readonly [red: number, green: number, blue: number, alpha: number];
  readonly renderTwoSided: boolean;
  readonly alphaBlend: boolean;
}

const db30Source = "DB-30 celestial-billboards-db30 db30.json 69f6e03a (manifest 04049f05)";
const flagBitsEvidence = `${db30Source} claim fbflags: D3DDrv.dll 05622dde 0x10014269 copies UFinalBlend +0x57c FrameBufferBlending and unpacks +0x580 bit 0 ZWrite, bit 1 ZTest, bit 2 AlphaTest, bit 3 TwoSided (shr 0 to 3, and 1), then +0x584 AlphaRef`;
const waterFallbackEvidence = "Engine.dll 4dd2f63c FBspDrawList::Render 0x10669de0: the first list node's surface holds 0x80000 (0x10669e5f, [ebp+0x38] at 0x10669eb4); the UWaterMaterial gate 0x1066a34a..0x1066a387 fails, and 0x1066a5c7..0x1066a65f fills Transient UFinalBlend 0x10db20c8 with +0x578 Material = the section material (+0x20), +0x57c FrameBufferBlending 2, +0x580 flags | 8 (TwoSided) | 4 (AlphaTest) & ~1 (ZWrite) | 2 (ZTest) and +0x584 AlphaRef 0, then binds it through SetMaterial +0x44 (GL2Shader 0, 0x1066a6a1); it jumps past the sun-zone ColorModifier wrap 0x1066aa70 to 0x1066ac8b, and only a list mixing sun and non-sun nodes ([ebp+0x48] 3, 0x1066acd1) rebinds each node's own material in the loop 0x1066ad4b";
const waterSourceEvidence = "RM-6 sea-surface-15_22.json cf7a0248 (verified-sea-surface.md, fallback route row); RM-43 rm43.json cebd3325 water-material.json (activeWaterFallbackRoute) and water-all33.json 4d276af4, where all 33 depth-2 ordinary water draws bind Transient.FinalBlend6 with ZWriteEnable 0 and AlphaBlendEnable 1";
const sunEvidence = `${db30Source} claim sun-final: Engine.dll 4dd2f63c 0x10657226 sets the transient UFinalBlend 0x10db1ebc +0x578 Material = the sun skin, +0x580 | 8 (TwoSided), +0x57c FrameBufferBlending 6, +0x580 & ~1 (ZWrite), | 2 (ZTest), & ~4 (AlphaTest), and writes no AlphaRef (sun.material.wrapper); sun.states alphaTest false`;
const moonEvidence = `${db30Source} claim moon-final: Engine.dll 4dd2f63c 0x106565e2 sets the transient UFinalBlend 0x10db1eb8 +0x578 Material = Skins[0], +0x580 | 8 (TwoSided), +0x57c FrameBufferBlending 6, +0x580 & ~1 (ZWrite), | 2 (ZTest), | 4 (AlphaTest), and moon.material.wrapper +0x584 AlphaRef 0; moon.states alphaFunc D3DCMP_GREATER (5) with ref 0, which the fragment keeps as discard a < ref: GREATER drops only a = 0, and under FB_Brighten SRCALPHA/ONE that fragment adds srcRGB * 0, so both leave the same pixels`;
const moonColourModifierEvidence = `${db30Source} moon.material.wrapper: the transient UColorModifier 0x10db1eb4 takes Material (+0x578) = the moon FinalBlend and keeps the runtime class defaults AlphaBlend True and RenderTwoSided True; claim moon-material-alpha: Engine.dll 4dd2f63c 0x10656698 writes its FColor +0x57c each frame as B, G, R 0xff and A = the moon fade byte; asset Engine.ColorModifier class default Color 255, 255, 255, 255 holds until that first write`;

export const FINAL_BLEND_FLAG_BITS = confirmedInterludeConstantRow("blend.final-blend-flag-bits", { zWrite: 1, zTest: 2, alphaTest: 4, twoSided: 8 }, flagBitsEvidence);

export const WATER_SECTION_FINAL_BLEND = confirmedInterludeConstantRow<TransientFinalBlendState>("bsp.water-section-final-blend",
  { wrapperNode: "Transient.FinalBlend", mode: 2, flags: 0xe, alphaRef: 0 }, `${waterSourceEvidence}; ${waterFallbackEvidence}`);

export const SUN_BILLBOARD_FINAL_BLEND = confirmedInterludeConstantRow<TransientFinalBlendState>("celestial.sun-final-blend",
  { wrapperNode: "Transient.FinalBlend", mode: 6, flags: 0xa, alphaRef: null }, sunEvidence);

export const MOON_BILLBOARD_FINAL_BLEND = confirmedInterludeConstantRow<TransientFinalBlendState>("celestial.moon-final-blend",
  { wrapperNode: "Transient.FinalBlend", mode: 6, flags: 0xe, alphaRef: 0 }, moonEvidence);

export const MOON_BILLBOARD_COLOUR_MODIFIER = confirmedInterludeConstantRow<TransientColourModifierState>("celestial.moon-colour-modifier",
  { wrapperNode: "Transient.ColorModifier", classDefaultColour: [255, 255, 255, 255], renderTwoSided: true, alphaBlend: true }, moonColourModifierEvidence);

function wrapperField(field: string, value: MaterialFieldValue, declaringClass: string, provenance: MaterialFieldProvenance): MaterialProgramField {
  return { field, declaredType: null, declaringClass, provenance, status: "typed", value };
}

function flagSet(flags: number, bit: number): boolean {
  return (flags & bit) !== 0;
}

function transientFinalBlendNode(innerRoot: string, state: TransientFinalBlendState): MaterialProgramNode {
  const blendName = BLEND_CONSTANTS.finalBlendPairs.runtimeDefault[state.mode]?.name;
  if (blendName === undefined) throw new MaterialProgramError(`Transient FinalBlend ${state.wrapperNode} has no FrameBufferBlending ${state.mode}.`);
  const bits = FINAL_BLEND_FLAG_BITS.value;
  const written = (field: string, value: MaterialFieldValue) => wrapperField(field, value, finalBlendClass, "engine-written");
  return {
    id: state.wrapperNode, class: finalBlendClass, status: "reviewed", gapReasons: [], image: null,
    fields: [
      written("Material", { node: innerRoot }), written("FrameBufferBlending", { ordinal: state.mode, name: blendName }),
      written("ZWrite", flagSet(state.flags, bits.zWrite)), written("ZTest", flagSet(state.flags, bits.zTest)),
      written("AlphaTest", flagSet(state.flags, bits.alphaTest)), written("TwoSided", flagSet(state.flags, bits.twoSided)), written("AlphaRef", state.alphaRef),
    ],
  };
}

function transientColourModifierNode(innerRoot: string, state: TransientColourModifierState): MaterialProgramNode {
  const [red, green, blue, alpha] = state.classDefaultColour;
  return {
    id: state.wrapperNode, class: colourModifierClass, status: "reviewed", gapReasons: [], image: null,
    fields: [
      wrapperField("Material", { node: innerRoot }, colourModifierClass, "engine-written"),
      wrapperField("Color", { R: red, G: green, B: blue, A: alpha }, colourModifierClass, "class-default"),
      wrapperField("RenderTwoSided", state.renderTwoSided, colourModifierClass, "class-default"),
      wrapperField("AlphaBlend", state.alphaBlend, colourModifierClass, "class-default"),
    ],
  };
}

function wrapProgram(program: MaterialProgram, wrapper: MaterialProgramNode): MaterialProgram {
  if (program.nodes.some(node => node.id === wrapper.id)) throw new MaterialProgramError(`Material program ${program.root} already holds a node ${wrapper.id}.`);
  return { ...program, root: wrapper.id, nodes: [wrapper, ...program.nodes] };
}

export function wrapProgramInTransientFinalBlend(program: MaterialProgram, row: ReferenceConstantRow<TransientFinalBlendState>): MaterialProgram {
  return wrapProgram(program, transientFinalBlendNode(program.root, row.value));
}

export function wrapProgramInTransientColourModifier(program: MaterialProgram, row: ReferenceConstantRow<TransientColourModifierState>): MaterialProgram {
  return wrapProgram(program, transientColourModifierNode(program.root, row.value));
}
