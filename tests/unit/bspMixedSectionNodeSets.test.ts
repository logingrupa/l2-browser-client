import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-sun-pass-rm33-fixtures.json?raw";
import { bspLightmapSlot } from "../../src/environment/model/bspLightmapSelection";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { isBspSectionDrawRefusal, planBspSectionDraw, type BspSectionDraw } from "../../src/scene/world/lighting/bspSectionDraw";
import type { LightmapSectionPlan } from "../../src/scene/world/lighting/tileLightmapSections";
import { sunAffectedNodeVisible, type TileLightingVisibility } from "../../src/scene/world/lighting/tileLightingVisibility";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { programOf, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

interface SectionNode { readonly node: number; readonly sunAffect: boolean; readonly firstIndex: number; readonly triangleCount: number }
interface NativeDraw { readonly firstIndex: number; readonly triangleCount: number; readonly wrapped: boolean; readonly slot: number; readonly node: number | null }
interface NativeRun { readonly scenario: string; readonly hour: number; readonly seenMask: number; readonly perNodePath: boolean; readonly slot: number;
  readonly draws: readonly NativeDraw[] }
interface Fixtures {
  readonly section34: { readonly section: number; readonly lightmapTexture: number; readonly childCount: number; readonly nodes: readonly SectionNode[];
    readonly nativeRuns: readonly NativeRun[] };
}

const { section34 } = JSON.parse(fixturesText) as Fixtures;
const indicesPerTriangle = 3, sunAffectedMask = 1, shelteredMask = 2;
const image = textureImageFor(swatchTexturePng());
const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.Texture", [swatchTextureNode("Synthetic.Texture", image)]))));
const loaded: LoadedNativeMaterial = { materialId: "Synthetic.Texture", program, plan: compileMaterialStagePlan(program), texturePixels: new Map(),
  textureMipChains: new Map() };
const sectionFlags = new Uint32Array(section34.section + 1);

function sectionPlan(nodes: readonly SectionNode[]): Extract<LightmapSectionPlan, { kind: "lightmapped" }> {
  return { kind: "lightmapped", chunkId: "20_21", primitive: 0, lightmapTexture: section34.lightmapTexture, nativeRenderSection: section34.section,
    sunAffectedNodes: nodes.filter(node => node.sunAffect).map(node => node.node), nodeCount: nodes.length, lightmapCoordinates: new Float32Array(0),
    nodeIndexRanges: nodes.map(node => ({ node: node.node, firstIndex: node.firstIndex, indexCount: node.triangleCount * indicesPerTriangle, sunAffected: node.sunAffect })) };
}

function drawOf(nodes: readonly SectionNode[]): BspSectionDraw {
  if (loaded.plan.status !== "compiled") throw new Error("the Texture root did not compile");
  const draw = planBspSectionDraw(loaded, loaded.plan, sectionPlan(nodes), sectionFlags,
    nodes.reduce((sum, node) => sum + node.triangleCount * indicesPerTriangle, 0), false);
  if (isBspSectionDrawRefusal(draw)) throw new Error(draw.reason);
  return draw;
}

const visibilityShowing = (visibleNodes: ReadonlySet<number>): TileLightingVisibility => ({
  frame: () => null, partitionNodes: emptyPartitionNodes, nodeRangeVisible: (_chunkOrdinal, node) => visibleNodes.has(node), nodeRangeListed: () => true,
});

const runMask = (sunAffect: boolean) => (sunAffect ? sunAffectedMask : shelteredMask);
const visibleNodesOfRun = (run: NativeRun) => new Set(section34.nodes.filter(node => (run.seenMask & runMask(node.sunAffect)) !== 0).map(node => node.node));

describe("mixed 20_21 section 34 node sets (RM-33 FBspDrawList::Render 0x1066acca)", () => {
  const draw = drawOf(section34.nodes);
  const mixedRun = section34.nativeRuns.find(run => run.perNodePath)!;

  it("draws the four ZoneInfo40 nodes wrapped and the eight ZoneInfo39 nodes raw, each at its native first index", () => {
    expect(draw.sunNodes).toBe("some-nodes");
    expect(draw.nodeSets.map(set => [set.sunZone, set.options.colourModifierStage.sunZoneAmbient, set.nodes])).toEqual([
      [true, true, mixedRun.draws.filter(entry => entry.wrapped).map(entry => entry.node)],
      [false, false, mixedRun.draws.filter(entry => !entry.wrapped).map(entry => entry.node)]]);
    const nodeSetOfFirstIndex = (firstIndex: number) => draw.indexRuns.find(run => run.firstIndex <= firstIndex && firstIndex < run.firstIndex + run.indexCount)!.nodeSet;
    for (const nativeDraw of mixedRun.draws) expect(nodeSetOfFirstIndex(nativeDraw.firstIndex), `node ${nativeDraw.node}`).toBe(nativeDraw.wrapped ? 0 : 1);
    expect(draw.indexRuns.reduce((sum, run) => sum + run.indexCount, 0))
      .toBe(mixedRun.draws.reduce((sum, nativeDraw) => sum + nativeDraw.triangleCount * indicesPerTriangle, 0));
    expect(draw.wrappedSunNodes).toEqual(draw.nodeSets[0]!.nodes);
  });

  it.each(section34.nativeRuns.map(run => [run.scenario, run.hour, run] as const))(
    "binds the one lightmap slot the native %s run at hour %s binds for every node set", (_, hour, run) => {
      const plan = sectionPlan(section34.nodes);
      const slot = bspLightmapSlot(hour, section34.childCount, sunAffectedNodeVisible(visibilityShowing(visibleNodesOfRun(run)), 0, plan));
      expect(slot).toBe(run.slot);
      for (const nativeDraw of run.draws) expect(nativeDraw.slot).toBe(slot);
    });

  it("draws a section of only the sun nodes as one wrapped set and one of only the sheltered nodes as one raw set, as the whole-section native runs do", () => {
    const wholeSectionRuns = section34.nativeRuns.filter(run => !run.perNodePath);
    expect(wholeSectionRuns.map(run => [run.seenMask, run.draws.map(entry => entry.wrapped)])).toEqual([[sunAffectedMask, [true]], [shelteredMask, [false]]]);
    for (const run of wholeSectionRuns) {
      const only = drawOf(section34.nodes.filter(node => (run.seenMask & runMask(node.sunAffect)) !== 0));
      expect(only.nodeSets.map(set => set.sunZone)).toEqual([run.draws[0]!.wrapped]);
      expect(only.indexRuns).toEqual([]);
    }
  });
});
