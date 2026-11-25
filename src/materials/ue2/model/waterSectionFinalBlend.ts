import { confirmedInterludeConstantRow } from "../../../shared/referenceConstant";
import { BLEND_CONSTANTS } from "./constants/blendConstants";
import { MaterialProgramError, type MaterialFieldValue, type MaterialProgram, type MaterialProgramField, type MaterialProgramNode } from "./materialProgram";
import { finalBlendClass } from "./modifierChain";

export const waterReflectionRouteOptionPendingReason = "water-reflection-route-option-pending";

const fallbackEvidence = "Engine.dll 4dd2f63c FBspDrawList::Render 0x10669de0: the first list node's surface holds 0x80000 (0x10669e5f, [ebp+0x38] at 0x10669eb4); the UWaterMaterial gate 0x1066a34a..0x1066a387 fails, and 0x1066a5c7..0x1066a65f fills Transient UFinalBlend 0x10db20c8 with +0x578 Material = the section material (+0x20), +0x57c FrameBufferBlending 2, +0x580 flags | 8 (TwoSided) | 4 (AlphaTest) & ~1 (ZWrite) | 2 (ZTest) and +0x584 AlphaRef 0, then binds it through SetMaterial +0x44 (GL2Shader 0, 0x1066a6a1); it jumps past the sun-zone ColorModifier wrap 0x1066aa70 to 0x1066ac8b, and only a list mixing sun and non-sun nodes ([ebp+0x48] 3, 0x1066acd1) rebinds each node's own material in the loop 0x1066ad4b";
const sourceEvidence = "RM-6 sea-surface-15_22.json cf7a0248 (verified-sea-surface.md, fallback route row); RM-43 rm43.json cebd3325 water-material.json (activeWaterFallbackRoute) and water-all33.json 4d276af4, where all 33 depth-2 ordinary water draws bind Transient.FinalBlend6 with ZWriteEnable 0 and AlphaBlendEnable 1";
const alphaBlendOrdinal = 2;

export const WATER_SECTION_FINAL_BLEND = confirmedInterludeConstantRow("bsp.water-section-final-blend", {
  wrapperNode: "Transient.FinalBlend", frameBufferBlending: alphaBlendOrdinal, zWrite: false, zTest: true, alphaTest: true, twoSided: true, alphaReference: 0,
}, `${sourceEvidence}; ${fallbackEvidence}`);

function engineWrittenField(field: string, value: MaterialFieldValue): MaterialProgramField {
  return { field, declaredType: null, declaringClass: finalBlendClass, provenance: "engine-written", status: "typed", value };
}

function waterSectionFinalBlendNode(sectionMaterialRoot: string): MaterialProgramNode {
  const { value } = WATER_SECTION_FINAL_BLEND;
  const blendName = BLEND_CONSTANTS.finalBlendPairs.runtimeDefault[value.frameBufferBlending]!.name;
  return {
    id: value.wrapperNode, class: finalBlendClass, status: "reviewed", gapReasons: [], image: null,
    fields: [
      engineWrittenField("Material", { node: sectionMaterialRoot }),
      engineWrittenField("FrameBufferBlending", { ordinal: value.frameBufferBlending, name: blendName }),
      engineWrittenField("ZWrite", value.zWrite), engineWrittenField("ZTest", value.zTest), engineWrittenField("AlphaTest", value.alphaTest),
      engineWrittenField("TwoSided", value.twoSided), engineWrittenField("AlphaRef", value.alphaReference),
    ],
  };
}

export function wrapProgramInWaterSectionFinalBlend(program: MaterialProgram): MaterialProgram {
  const wrapper = waterSectionFinalBlendNode(program.root);
  if (program.nodes.some(node => node.id === wrapper.id)) throw new MaterialProgramError(`Material program ${program.root} already holds a node ${wrapper.id}.`);
  return { ...program, root: wrapper.id, nodes: [wrapper, ...program.nodes] };
}
