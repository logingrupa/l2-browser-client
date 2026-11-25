import type { BspDrawOptions, LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import { passTwoSidedUnderOuterColourModifier } from "../../../materials/ue2/model/blendTable";
import { rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";
import { sectionDrawsWithoutCulling } from "../bspVisibility/core/bspDrawCullMode";
import { bspStageColourOperation, bspStageEligibility } from "./bspDrawStage";
import type { LightmapSectionPlan, SectionNodeIndexRange, SectionSunAffect } from "./tileLightmapSections";

export type SectionSunNodes = "every-node" | "no-node" | "some-nodes";

export interface BspNodeSetDraw {
  readonly sunZone: boolean;
  readonly options: BspDrawOptions;
  readonly cullsWithScene: boolean;
  readonly nodes: readonly number[];
}

export interface BspIndexRun {
  readonly nodeSet: number;
  readonly firstIndex: number;
  readonly indexCount: number;
}

export interface BspSectionDraw {
  readonly sunNodes: SectionSunNodes;
  readonly nodeSets: readonly BspNodeSetDraw[];
  readonly indexRuns: readonly BspIndexRun[];
  readonly wrappedSunNodes: readonly number[];
  readonly reasons: readonly string[];
}

export const bspAmbientSamplerUnreplayedReason = "bsp-ambient-sampler-unreplayed";
export const renderSectionOutsidePayloadReason = "lighting-render-section-outside-payload";

type DrawnSectionPlan = Exclude<LightmapSectionPlan, { kind: "gap" }>;

const sunZoneNodeSet = 0, rawNodeSet = 1;

function placedSunAffect(plan: DrawnSectionPlan): SectionSunAffect {
  if (plan.kind === "unlit") return plan.sunAffect;
  return { status: "placed", sunAffectedNodes: plan.sunAffectedNodes, nodeCount: plan.nodeCount, nodeIndexRanges: plan.nodeIndexRanges };
}

function sunNodesOf(sunAffect: SectionSunAffect): SectionSunNodes {
  if (sunAffect.status === "gap" || sunAffect.sunAffectedNodes.length === 0) return "no-node";
  return sunAffect.sunAffectedNodes.length === sunAffect.nodeCount ? "every-node" : "some-nodes";
}

function indexRunsOf(ranges: readonly SectionNodeIndexRange[]): BspIndexRun[] {
  const runs: BspIndexRun[] = [];
  for (const range of [...ranges].sort((first, second) => first.firstIndex - second.firstIndex)) {
    const nodeSet = range.sunAffected ? sunZoneNodeSet : rawNodeSet, last = runs.at(-1);
    if (last !== undefined && last.nodeSet === nodeSet && last.firstIndex + last.indexCount === range.firstIndex) {
      runs[runs.length - 1] = { ...last, indexCount: last.indexCount + range.indexCount };
    } else runs.push({ nodeSet, firstIndex: range.firstIndex, indexCount: range.indexCount });
  }
  return runs;
}

export function planBspSectionDraw(loaded: LoadedNativeMaterial, stagePlan: CompiledMaterialStagePlan, plan: DrawnSectionPlan, sectionPolyFlags: Uint32Array):
  BspSectionDraw | string {
  if (plan.nativeRenderSection < 0 || plan.nativeRenderSection >= sectionPolyFlags.length) return `${renderSectionOutsidePayloadReason}:${plan.nativeRenderSection}`;
  const sunAffect = placedSunAffect(plan), sunNodes = sunNodesOf(sunAffect), ranges = sunAffect.status === "placed" ? sunAffect.nodeIndexRanges : [];
  const { modulation, rootChainWithoutColourModifier } = bspStageEligibility(loaded, stagePlan), operation = bspStageColourOperation(loaded);
  const sectionWithoutCulling = sectionDrawsWithoutCulling(sectionPolyFlags[plan.nativeRenderSection]!);
  const nodeSetDraw = (sunZone: boolean): BspNodeSetDraw => {
    const twoSided = sunZone ? passTwoSidedUnderOuterColourModifier(loaded.program) : stagePlan.blend.twoSided;
    const cullsWithScene = !sectionWithoutCulling && !twoSided;
    return { sunZone, cullsWithScene, nodes: ranges.filter(range => range.sunAffected === sunZone).map(range => range.node),
      options: { cull: cullsWithScene ? "clockwise" : "none", colourModifierStage: { modulation, sunZoneAmbient: sunZone && rootChainWithoutColourModifier } } };
  };
  const nodeSets = sunNodes === "some-nodes" ? [nodeSetDraw(true), nodeSetDraw(false)] : [nodeSetDraw(sunNodes === "every-node")];
  const wrapperDraws = nodeSets.some(set => set.options.colourModifierStage.sunZoneAmbient), rawSetDraws = nodeSets.some(set => !set.sunZone);
  const stageDraws = wrapperDraws || rootChainHoldsColourModifier(stagePlan);
  const reasons = [...(sunAffect.status === "gap" ? [sunAffect.reason] : []),
    ...(rawSetDraws && stagePlan.blend.twoSidedGap !== null ? [stagePlan.blend.twoSidedGap] : []),
    ...(wrapperDraws ? [bspAmbientSamplerUnreplayedReason] : []),
    ...(stageDraws && operation.operation === "global-modulation" && plan.kind === "unlit" ? [operation.reason] : [])];
  return { sunNodes, nodeSets, indexRuns: nodeSets.length === 1 ? [] : indexRunsOf(ranges),
    wrappedSunNodes: wrapperDraws && sunAffect.status === "placed" ? sunAffect.sunAffectedNodes : [], reasons };
}
