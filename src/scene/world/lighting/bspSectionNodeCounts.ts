import type { BspSectionDraw } from "./bspSectionDraw";
import type { LightmapSectionPlan } from "./tileLightmapSections";
import type { TileLightingVisibility } from "./tileLightingVisibility";

export interface SectionNodeCounts {
  readonly nodeCount: number;
  readonly sunAffectedNodeCount: number;
}

export function sectionNodeCountsOf(plan: LightmapSectionPlan): SectionNodeCounts | null {
  if (plan.kind === "lightmapped") return { nodeCount: plan.nodeCount, sunAffectedNodeCount: plan.sunAffectedNodes.length };
  if (plan.kind === "unlit" && plan.sunAffect.status === "placed") return { nodeCount: plan.sunAffect.nodeCount, sunAffectedNodeCount: plan.sunAffect.sunAffectedNodes.length };
  return null;
}

export function wrappedSunNodesInFrame(visibility: TileLightingVisibility | null, chunkOrdinal: number, draw: Pick<BspSectionDraw, "wrappedSunNodes"> | null): number {
  if (draw === null) return 0;
  if (visibility === null) return draw.wrappedSunNodes.length;
  return draw.wrappedSunNodes.filter(node => visibility.nodeRangeVisible(chunkOrdinal, node)).length;
}
