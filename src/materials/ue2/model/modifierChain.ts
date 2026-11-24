import { readReferenceField } from "./materialFieldValues";
import { programNode, TEXTURE_COORDINATE_MODIFIER_CLASSES, type MaterialProgram, type MaterialProgramNode } from "./materialProgram";

export const colourModifierClass = "Engine.ColorModifier";
export const finalBlendClass = "Engine.FinalBlend";

const modifierChainClasses = new Set<string>([colourModifierClass, finalBlendClass, ...TEXTURE_COORDINATE_MODIFIER_CLASSES]);
const modifierInnerField = "Material";
const maximumModifierChainDepth = 128;

export type ModifierChainEnd =
  | { readonly kind: "terminal"; readonly node: MaterialProgramNode }
  | { readonly kind: "gap"; readonly node: string; readonly reason: string };

export interface ModifierChain {
  readonly modifiers: readonly MaterialProgramNode[];
  readonly end: ModifierChainEnd;
}

function chainGap(node: string, reason: string): ModifierChainEnd {
  return { kind: "gap", node, reason };
}

export function walkModifierChain(program: MaterialProgram, start: MaterialProgramNode): ModifierChain {
  const modifiers: MaterialProgramNode[] = [];
  let node = start;
  for (let depth = 0; depth <= maximumModifierChainDepth; depth += 1) {
    if (node.status !== "reviewed") return { modifiers, end: chainGap(node.id, node.gapReasons[0] ?? `material-class-unported:${node.class}`) };
    if (!modifierChainClasses.has(node.class)) return { modifiers, end: { kind: "terminal", node } };
    modifiers.push(node);
    const inner = readReferenceField(node, modifierInnerField);
    if (inner.kind === "none") return { modifiers, end: chainGap(node.id, `material-reference-absent:${node.id}.${modifierInnerField}`) };
    if (inner.kind === "external") return { modifiers, end: chainGap(node.id, `material-reference-external:${inner.object}`) };
    node = programNode(program, inner.nodeId);
  }
  return { modifiers, end: chainGap(start.id, `material-modifier-chain-exceeds:${maximumModifierChainDepth}`) };
}

export function modifierChainBelowHoldsColourModifier(program: MaterialProgram, modifier: MaterialProgramNode): boolean {
  return walkModifierChain(program, modifier).modifiers.slice(1).some(node => node.class === colourModifierClass);
}
