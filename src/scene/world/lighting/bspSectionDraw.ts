import type { BspDrawOptions, LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import { passTwoSidedUnderOuterColourModifier } from "../../../materials/ue2/model/blendTable";
import { rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";
import { sectionDrawsWithoutCulling } from "../bspVisibility/core/bspDrawCullMode";
import { bspStageColourOperation, bspStageEligibility } from "./bspDrawStage";
import type { LightmapSectionPlan, SectionSunAffect } from "./tileLightmapSections";

export type SectionSunNodes = "every-node" | "no-node" | "some-nodes";

export interface BspSectionDraw {
  readonly options: BspDrawOptions;
  readonly cullsWithScene: boolean;
  readonly sunNodes: SectionSunNodes;
  readonly sunVertexWeights: Float32Array | null;
  readonly wrappedSunNodes: readonly number[];
  readonly reasons: readonly string[];
}

export const sectionMixedSunCullReason = "bsp-section-mixed-sun-cull";
export const bspAmbientSamplerUnreplayedReason = "bsp-ambient-sampler-unreplayed";
export const bspAmbientStageOrderUnresolvedReason = "bsp-ambient-stage-order-unresolved";
export const renderSectionOutsidePayloadReason = "lighting-render-section-outside-payload";

type DrawnSectionPlan = Exclude<LightmapSectionPlan, { kind: "gap" }>;

function placedSunAffect(plan: DrawnSectionPlan): SectionSunAffect {
  if (plan.kind === "unlit") return plan.sunAffect;
  return { status: "placed", sunAffectedNodes: plan.sunAffectedNodes, nodeCount: plan.nodeCount, vertexWeights: plan.sunAffectWeights };
}

function sunNodesOf(sunAffect: SectionSunAffect): SectionSunNodes {
  if (sunAffect.status === "gap" || sunAffect.sunAffectedNodes.length === 0) return "no-node";
  return sunAffect.sunAffectedNodes.length === sunAffect.nodeCount ? "every-node" : "some-nodes";
}

function passTwoSidedOf(loaded: LoadedNativeMaterial, stagePlan: CompiledMaterialStagePlan, sunNodes: SectionSunNodes): { twoSided: boolean; reasons: string[] } {
  const unwrapped = { twoSided: stagePlan.blend.twoSided, reasons: stagePlan.blend.twoSidedGap === null ? [] : [stagePlan.blend.twoSidedGap] };
  if (sunNodes === "no-node") return unwrapped;
  const wrapped = passTwoSidedUnderOuterColourModifier(loaded.program);
  if (sunNodes === "every-node") return { twoSided: wrapped, reasons: [] };
  return wrapped === stagePlan.blend.twoSided ? unwrapped : { ...unwrapped, reasons: [...unwrapped.reasons, sectionMixedSunCullReason] };
}

export function planBspSectionDraw(loaded: LoadedNativeMaterial, stagePlan: CompiledMaterialStagePlan, plan: DrawnSectionPlan, sectionPolyFlags: Uint32Array):
  BspSectionDraw | string {
  if (plan.nativeRenderSection < 0 || plan.nativeRenderSection >= sectionPolyFlags.length) return `${renderSectionOutsidePayloadReason}:${plan.nativeRenderSection}`;
  const sunAffect = placedSunAffect(plan), sunNodes = sunNodesOf(sunAffect);
  const { modulation, rootChainWithoutColourModifier } = bspStageEligibility(loaded, stagePlan), operation = bspStageColourOperation(loaded);
  const wrapperDraws = rootChainWithoutColourModifier && sunNodes !== "no-node";
  const twoSided = passTwoSidedOf(loaded, stagePlan, sunNodes);
  const cullsWithScene = !sectionDrawsWithoutCulling(sectionPolyFlags[plan.nativeRenderSection]!) && !twoSided.twoSided;
  const stageDraws = wrapperDraws || rootChainHoldsColourModifier(stagePlan);
  const reasons = [...(sunAffect.status === "gap" ? [sunAffect.reason] : []), ...twoSided.reasons,
    ...(wrapperDraws ? [bspAmbientSamplerUnreplayedReason] : []),
    ...(stageDraws && modulation === "modulate2x" ? [bspAmbientStageOrderUnresolvedReason] : []),
    ...(stageDraws && operation.operation === "global-modulation" && plan.kind === "unlit" ? [operation.reason] : [])];
  return { options: { cull: cullsWithScene ? "clockwise" : "none", colourModifierStage: { modulation, sunZoneAmbient: wrapperDraws } }, cullsWithScene, sunNodes,
    sunVertexWeights: wrapperDraws && sunAffect.status === "placed" ? sunAffect.vertexWeights : null,
    wrappedSunNodes: wrapperDraws && sunAffect.status === "placed" ? sunAffect.sunAffectedNodes : [], reasons };
}
