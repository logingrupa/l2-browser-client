import { describe, expect, it } from "vitest";
import type { BspSectionDraw } from "../../src/scene/world/lighting/bspSectionDraw";
import { sectionNodeCountsOf, wrappedSunNodesInFrame } from "../../src/scene/world/lighting/bspSectionNodeCounts";
import type { TileLightingVisibility } from "../../src/scene/world/lighting/tileLightingVisibility";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";

const wrappedDraw = (wrappedSunNodes: readonly number[]): BspSectionDraw => ({ sunNodes: "every-node", materialRoute: "section-material", nodeSets: [{ sunZone: true, cullsWithScene: true,
  nodes: wrappedSunNodes, options: { cull: "clockwise", colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: wrappedSunNodes.length > 0 } } }],
  indexRuns: [], wrappedSunNodes, reasons: [] });

const visibilityShowing = (visibleNodes: readonly number[]): TileLightingVisibility => ({
  frame: () => null, partitionNodes: emptyPartitionNodes, nodeRangeVisible: (_chunkOrdinal, node) => visibleNodes.includes(node), nodeRangeListed: () => true,
});

describe("BSP section node counts", () => {
  it("counts the nodes and sun-affected nodes of a lightmapped and a placed unlit section, and none for a gap", () => {
    expect(sectionNodeCountsOf({ kind: "lightmapped", chunkId: "chunk", primitive: 0, lightmapTexture: 0, nativeRenderSection: 0, sunAffectedNodes: [4, 9],
      nodeCount: 3, nodeIndexRanges: [], lightmapCoordinates: new Float32Array(0) })).toEqual({ nodeCount: 3, sunAffectedNodeCount: 2 });
    expect(sectionNodeCountsOf({ kind: "unlit", chunkId: "chunk", primitive: 1, reason: "section-unlit", nativeRenderSection: 1,
      sunAffect: { status: "placed", sunAffectedNodes: [], nodeCount: 5, nodeIndexRanges: [] } })).toEqual({ nodeCount: 5, sunAffectedNodeCount: 0 });
    expect(sectionNodeCountsOf({ kind: "unlit", chunkId: "chunk", primitive: 1, reason: "section-unlit", nativeRenderSection: 1,
      sunAffect: { status: "gap", reason: "bsp-section-sun-affect-unresolved" } })).toBeNull();
    expect(sectionNodeCountsOf({ kind: "gap", chunkId: "chunk", primitive: 2, reason: "lighting-section-texture-invalid:9" })).toBeNull();
  });

  it("counts only the wrapped sun-zone nodes the visibility walk draws in the frame, and every one without a walk", () => {
    expect(wrappedSunNodesInFrame(visibilityShowing([7]), 0, wrappedDraw([7, 8]))).toBe(1);
    expect(wrappedSunNodesInFrame(visibilityShowing([]), 0, wrappedDraw([7, 8]))).toBe(0);
    expect(wrappedSunNodesInFrame(null, 0, wrappedDraw([7, 8]))).toBe(2);
    expect(wrappedSunNodesInFrame(visibilityShowing([7]), 0, null)).toBe(0);
  });
});
