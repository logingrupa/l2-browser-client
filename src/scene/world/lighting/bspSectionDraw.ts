import type { BspDrawOptions, LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import { passTwoSidedUnderOuterColourModifier } from "../../../materials/ue2/model/blendTable";
import { rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";
import { bspDrawListPassesWithoutCulling } from "../bspVisibility/core/bspDrawCullMode";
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

export const renderSectionOutsidePayloadReason = "lighting-render-section-outside-payload";
export const nodeIndexRunsUntiledReason = "bsp-section-node-index-runs-untiled";
export const nodeSetAppendOrderUnstagedReason = "bsp-node-set-append-order-unstaged";

type DrawnSectionPlan = Exclude<LightmapSectionPlan, { kind: "gap" }>;

export interface BspNodeSetCull {
  readonly withoutCulling: boolean;
  readonly appendOrderDecides: boolean;
}

export function bspNodeSetCulls(sectionPolyFlags: number, nodeSetPassTwoSided: readonly boolean[], nodesSortIntoOwnLists: boolean): BspNodeSetCull[] {
  if (nodesSortIntoOwnLists) {
    return nodeSetPassTwoSided.map(passTwoSided => ({ withoutCulling: bspDrawListPassesWithoutCulling(sectionPolyFlags, [passTwoSided])[0]!, appendOrderDecides: false }));
  }
  const listedFirstToLast = bspDrawListPassesWithoutCulling(sectionPolyFlags, nodeSetPassTwoSided);
  const listedLastToFirst = bspDrawListPassesWithoutCulling(sectionPolyFlags, [...nodeSetPassTwoSided].reverse()).reverse();
  return listedFirstToLast.map((withoutCulling, set) => ({ withoutCulling: withoutCulling && listedLastToFirst[set]!,
    appendOrderDecides: withoutCulling !== listedLastToFirst[set] }));
}

function placedSunAffect(plan: DrawnSectionPlan): SectionSunAffect {
  if (plan.kind === "unlit") return plan.sunAffect;
  return { status: "placed", sunAffectedNodes: plan.sunAffectedNodes, nodeCount: plan.nodeCount, nodeIndexRanges: plan.nodeIndexRanges };
}

function sunNodesOf(sunAffect: SectionSunAffect): SectionSunNodes {
  if (sunAffect.status === "gap" || sunAffect.sunAffectedNodes.length === 0) return "no-node";
  return sunAffect.sunAffectedNodes.length === sunAffect.nodeCount ? "every-node" : "some-nodes";
}

function indexRunsOf(ranges: readonly SectionNodeIndexRange[], nodeSets: readonly BspNodeSetDraw[]): BspIndexRun[] {
  const runs: BspIndexRun[] = [];
  for (const range of [...ranges].sort((first, second) => first.firstIndex - second.firstIndex)) {
    const nodeSet = nodeSets.findIndex(set => set.sunZone === range.sunAffected), last = runs.at(-1);
    if (last !== undefined && last.nodeSet === nodeSet && last.firstIndex + last.indexCount === range.firstIndex) {
      runs[runs.length - 1] = { ...last, indexCount: last.indexCount + range.indexCount };
    } else runs.push({ nodeSet, firstIndex: range.firstIndex, indexCount: range.indexCount });
  }
  return runs;
}

function indexRunsTileSection(runs: readonly BspIndexRun[], sectionIndexCount: number): boolean {
  let nextIndex = 0;
  for (const run of runs) {
    if (run.firstIndex !== nextIndex) return false;
    nextIndex += run.indexCount;
  }
  return nextIndex === sectionIndexCount;
}

export function planBspSectionDraw(loaded: LoadedNativeMaterial, stagePlan: CompiledMaterialStagePlan, plan: DrawnSectionPlan, sectionPolyFlags: Uint32Array,
  sectionIndexCount: number): BspSectionDraw | string {
  if (plan.nativeRenderSection < 0 || plan.nativeRenderSection >= sectionPolyFlags.length) return `${renderSectionOutsidePayloadReason}:${plan.nativeRenderSection}`;
  const sunAffect = placedSunAffect(plan), sunNodes = sunNodesOf(sunAffect), ranges = sunAffect.status === "placed" ? sunAffect.nodeIndexRanges : [];
  const { modulation, rootChainWithoutColourModifier } = bspStageEligibility(loaded, stagePlan), operation = bspStageColourOperation(loaded);
  const sunZones = sunNodes === "some-nodes" ? [true, false] : [sunNodes === "every-node"];
  const passTwoSided = sunZones.map(sunZone => sunZone ? passTwoSidedUnderOuterColourModifier(loaded.program) : stagePlan.blend.twoSided);
  const culls = bspNodeSetCulls(sectionPolyFlags[plan.nativeRenderSection]!, passTwoSided, stagePlan.blend.requiresSorting === true);
  const nodeSets = sunZones.map((sunZone, set): BspNodeSetDraw => {
    const cullsWithScene = !culls[set]!.withoutCulling;
    return { sunZone, cullsWithScene, nodes: ranges.filter(range => range.sunAffected === sunZone).map(range => range.node),
      options: { cull: cullsWithScene ? "clockwise" : "none", colourModifierStage: { modulation, sunZoneAmbient: sunZone && rootChainWithoutColourModifier } } };
  });
  const indexRuns = nodeSets.length === 1 ? [] : indexRunsOf(ranges, nodeSets);
  if (nodeSets.length > 1 && !indexRunsTileSection(indexRuns, sectionIndexCount)) return `${nodeIndexRunsUntiledReason}:${plan.nativeRenderSection}`;
  const wrapperDraws = nodeSets.some(set => set.options.colourModifierStage.sunZoneAmbient);
  const stageDraws = wrapperDraws || rootChainHoldsColourModifier(stagePlan);
  const reasons = [...(sunAffect.status === "gap" ? [sunAffect.reason] : []),
    ...(stageDraws && operation.operation === "global-modulation" && plan.kind === "unlit" ? [operation.reason] : []),
    ...(culls.some(cull => cull.appendOrderDecides) ? [nodeSetAppendOrderUnstagedReason] : [])];
  return { sunNodes, nodeSets, indexRuns,
    wrappedSunNodes: wrapperDraws && sunAffect.status === "placed" ? sunAffect.sunAffectedNodes : [], reasons };
}
