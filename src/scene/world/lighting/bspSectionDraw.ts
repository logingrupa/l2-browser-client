import type { BspDrawOptions, LoadedNativeMaterial } from "../../../materials/ue2/babylon/material";
import { passTwoSidedUnderOuterColourModifier } from "../../../materials/ue2/model/blendTable";
import { compileMaterialStagePlan, rootChainHoldsColourModifier, type CompiledMaterialStagePlan } from "../../../materials/ue2/model/stagePlan";
import { WATER_SECTION_FINAL_BLEND, wrapProgramInTransientFinalBlend } from "../../../materials/ue2/model/transientFinalBlend";
import { bspDrawListPassesWithoutCulling } from "../bspVisibility/core/bspDrawCullMode";
import { bspStageColourOperation, bspStageEligibility } from "./bspDrawStage";
import type { LightmapSectionPlan, SectionNodeIndexRange, SectionSunAffect } from "./tileLightmapSections";

export type SectionSunNodes = "every-node" | "no-node" | "some-nodes";
export type BspSectionMaterialRoute = "section-material" | "water-final-blend";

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

export interface DrawnSectionMaterial {
  readonly loaded: LoadedNativeMaterial;
  readonly plan: CompiledMaterialStagePlan;
}

export interface BspSectionDraw {
  readonly sunNodes: SectionSunNodes;
  readonly materialRoute: BspSectionMaterialRoute;
  readonly material: DrawnSectionMaterial;
  readonly nodeSets: readonly BspNodeSetDraw[];
  readonly indexRuns: readonly BspIndexRun[];
  readonly wrappedSunNodes: readonly number[];
  readonly reasons: readonly string[];
}

export type BspSectionDrawRefusalStatus = "lighting-gap" | "library-diagnostic";

export interface BspSectionDrawRefusal {
  readonly refusal: BspSectionDrawRefusalStatus;
  readonly reason: string;
}

export const renderSectionOutsidePayloadReason = "lighting-render-section-outside-payload";
export const nodeIndexRunsUntiledReason = "bsp-section-node-index-runs-untiled";
export const nodeSetAppendOrderUnstagedReason = "bsp-node-set-append-order-unstaged";
export const waterSectionFinalBlendDiagnosticReason = "water-section-final-blend-diagnostic";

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

function sectionMaterialRoute(waterSurface: boolean, sunNodes: SectionSunNodes): BspSectionMaterialRoute {
  return waterSurface && sunNodes !== "some-nodes" ? "water-final-blend" : "section-material";
}

function lightingGap(reason: string): BspSectionDrawRefusal {
  return { refusal: "lighting-gap", reason };
}

export function isBspSectionDrawRefusal<Planned extends object>(planned: Planned | BspSectionDrawRefusal): planned is BspSectionDrawRefusal {
  return "refusal" in planned;
}

function drawnSectionMaterial(loaded: LoadedNativeMaterial, stagePlan: CompiledMaterialStagePlan, route: BspSectionMaterialRoute): DrawnSectionMaterial | BspSectionDrawRefusal {
  if (route === "section-material") return { loaded, plan: stagePlan };
  const program = wrapProgramInTransientFinalBlend(loaded.program, WATER_SECTION_FINAL_BLEND), plan = compileMaterialStagePlan(program);
  if (plan.status === "compiled") return { loaded: { ...loaded, program, plan }, plan };
  return { refusal: "library-diagnostic", reason: `${waterSectionFinalBlendDiagnosticReason}:${plan.reasons.join("|")}` };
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
  sectionIndexCount: number, waterSurface: boolean): BspSectionDraw | BspSectionDrawRefusal {
  if (plan.nativeRenderSection < 0 || plan.nativeRenderSection >= sectionPolyFlags.length) return lightingGap(`${renderSectionOutsidePayloadReason}:${plan.nativeRenderSection}`);
  const sunAffect = placedSunAffect(plan), sunNodes = sunNodesOf(sunAffect), ranges = sunAffect.status === "placed" ? sunAffect.nodeIndexRanges : [];
  const materialRoute = sectionMaterialRoute(waterSurface, sunNodes);
  const material = drawnSectionMaterial(loaded, stagePlan, materialRoute);
  if (isBspSectionDrawRefusal(material)) return material;
  const drawnPlan = material.plan, sunZoneWrapper = materialRoute === "section-material";
  const { modulation, rootChainWithoutColourModifier } = bspStageEligibility(loaded, stagePlan), operation = bspStageColourOperation(loaded);
  const sunZones = sunNodes === "some-nodes" ? [true, false] : [sunNodes === "every-node"];
  const passTwoSided = sunZones.map(sunZone => sunZone && sunZoneWrapper ? passTwoSidedUnderOuterColourModifier(loaded.program) : drawnPlan.blend.twoSided);
  const culls = bspNodeSetCulls(sectionPolyFlags[plan.nativeRenderSection]!, passTwoSided, stagePlan.blend.requiresSorting === true);
  const nodeSets = sunZones.map((sunZone, set): BspNodeSetDraw => {
    const cullsWithScene = !culls[set]!.withoutCulling;
    return { sunZone, cullsWithScene, nodes: ranges.filter(range => range.sunAffected === sunZone).map(range => range.node),
      options: { cull: cullsWithScene ? "clockwise" : "none",
        colourModifierStage: { modulation, sunZoneAmbient: sunZone && sunZoneWrapper && rootChainWithoutColourModifier } } };
  });
  const indexRuns = nodeSets.length === 1 ? [] : indexRunsOf(ranges, nodeSets);
  if (nodeSets.length > 1 && !indexRunsTileSection(indexRuns, sectionIndexCount)) return lightingGap(`${nodeIndexRunsUntiledReason}:${plan.nativeRenderSection}`);
  const wrapperDraws = nodeSets.some(set => set.options.colourModifierStage.sunZoneAmbient);
  const stageDraws = wrapperDraws || rootChainHoldsColourModifier(drawnPlan);
  const reasons = [...(sunAffect.status === "gap" ? [sunAffect.reason] : []),
    ...(stageDraws && operation.operation === "global-modulation" && plan.kind === "unlit" ? [operation.reason] : []),
    ...(culls.some(cull => cull.appendOrderDecides) ? [nodeSetAppendOrderUnstagedReason] : [])];
  return { sunNodes, materialRoute, material, nodeSets, indexRuns,
    wrappedSunNodes: wrapperDraws && sunAffect.status === "placed" ? sunAffect.sunAffectedNodes : [], reasons };
}
