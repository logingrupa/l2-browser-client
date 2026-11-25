import { BLEND_CONSTANTS } from "./constants/blendConstants";
import { readEnumOrdinal, readReferenceField } from "./materialFieldValues";
import { programField, programNode, type MaterialProgram, type MaterialProgramNode } from "./materialProgram";

export const materialRequiresSortingInputUnreadReason = "material-requires-sorting-input-unread";

const modifierChildField = "Material";
const { finalBlendSortingFrameBufferBlendings, requiresSortingClassRules, shaderSortingOutputBlendings, textureSortingFlag } = BLEND_CONSTANTS;

function readsFields(node: MaterialProgramNode, fieldNames: readonly string[]): boolean {
  return node.status === "reviewed" && fieldNames.every(fieldName => programField(node, fieldName) !== null);
}

function shaderRequiresSorting(node: MaterialProgramNode): boolean {
  const ordinal = readEnumOrdinal(node, "OutputBlending");
  if (ordinal === 0) return readReferenceField(node, "Opacity").kind !== "none";
  return shaderSortingOutputBlendings.runtimeDefault.includes(ordinal);
}

function textureRequiresSorting(node: MaterialProgramNode): boolean {
  return programField(node, textureSortingFlag.runtimeDefault)?.value === true;
}

function nodeRequiresSorting(program: MaterialProgram, node: MaterialProgramNode, visited: ReadonlySet<string>): boolean | null {
  const rule = requiresSortingClassRules.runtimeDefault[node.class];
  if (rule === undefined || visited.has(node.id)) return null;
  switch (rule) {
    case "never":
    case "material-default":
      return false;
    case "frame-buffer-blending":
      return readsFields(node, ["FrameBufferBlending"]) ? finalBlendSortingFrameBufferBlendings.runtimeDefault.includes(readEnumOrdinal(node, "FrameBufferBlending")) : null;
    case "output-blending":
      return readsFields(node, ["OutputBlending", "Opacity"]) ? shaderRequiresSorting(node) : null;
    case "alpha-texture":
      return node.status === "reviewed" ? textureRequiresSorting(node) : null;
    case "runtime-material-child":
      return null;
    case "material-child": {
      if (!readsFields(node, [modifierChildField])) return null;
      const child = readReferenceField(node, modifierChildField);
      if (child.kind === "none") return false;
      if (child.kind === "external") return null;
      return nodeRequiresSorting(program, programNode(program, child.nodeId), new Set([...visited, node.id]));
    }
  }
}

export function materialRequiresSorting(program: MaterialProgram): boolean | null {
  return nodeRequiresSorting(program, programNode(program, program.root), new Set());
}
