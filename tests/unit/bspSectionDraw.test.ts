import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Color4 } from "@babylonjs/core/Maths/math.color";
import { Scene } from "@babylonjs/core/scene";
import fixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import { bspAmbientUniformName } from "../../src/materials/ue2/babylon/fragmentChain";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { createNativeMaterial } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { BSP_DRAW_CULL_CONSTANTS } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";
import {
  isBspSectionDrawRefusal, nodeIndexRunsUntiledReason, nodeSetAppendOrderUnstagedReason, planBspSectionDraw, type BspSectionDraw, renderSectionOutsidePayloadReason,
} from "../../src/scene/world/lighting/bspSectionDraw";
import type { LightmapSectionPlan } from "../../src/scene/world/lighting/tileLightmapSections";
import { hourlyEnvironmentAt } from "../support/hourlyLightingInputsFixture";
import {
  enumValue, field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, type FixtureProgramNode,
} from "../support/materialProgramFixture";

interface Fixtures {
  readonly worldFlagDistribution: { readonly rows: readonly { readonly polyFlagsHex: string; readonly hasPFTwoSided: boolean }[] };
  readonly bspAmbientTimeenv0: readonly { readonly hour: number; readonly value: readonly number[] }[];
  readonly wrapperLiveColour: { readonly colourBgra: readonly number[] };
}

const fixtures = JSON.parse(fixturesText) as Fixtures;
const image = textureImageFor(swatchTexturePng());
const twoSidedSurfaceFlags = Number(fixtures.worldFlagDistribution.rows.find(row => row.hasPFTwoSided)!.polyFlagsHex);
const oneSidedSurfaceFlags = Number(fixtures.worldFlagDistribution.rows.find(row => !row.hasPFTwoSided)!.polyFlagsHex);
const sectionFlags = Uint32Array.of(oneSidedSurfaceFlags & BSP_DRAW_CULL_CONSTANTS.sectionPolyFlagsMask.runtimeDefault,
  twoSidedSurfaceFlags & BSP_DRAW_CULL_CONSTANTS.sectionPolyFlagsMask.runtimeDefault);

function loadedProgram(root: string, nodes: FixtureProgramNode[]): { loaded: LoadedNativeMaterial; plan: CompiledMaterialStagePlan } {
  const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, [...nodes, swatchTextureNode("Synthetic.Texture", image)]))));
  const plan = compileMaterialStagePlan(program);
  if (plan.status !== "compiled") throw new Error(`${root} did not compile`);
  return { loaded: { materialId: root, program, plan, texturePixels: new Map(), textureMipChains: new Map() }, plan };
}

const twoSidedShader = () => loadedProgram("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")),
  field("OutputBlending", enumValue(0, "OB_Normal")), field("TwoSided", true)])]);
const sortedTwoSidedShader = () => loadedProgram("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")),
  field("OutputBlending", enumValue(3, "OB_Translucent")), field("TwoSided", true)])]);
const treatedAsTwoSidedShader = () => loadedProgram("Synthetic.Shader", [reviewedNode("Synthetic.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Synthetic.Texture")),
  field("OutputBlending", enumValue(0, "OB_Normal")), field("TwoSided", true), field("TreatAsTwoSided", true)])]);
const colourModifierUnderFinalBlend = () => loadedProgram("Synthetic.Blend", [reviewedNode("Synthetic.Blend", "Engine.FinalBlend", [
  field("Material", nodeReference("Synthetic.Modifier")), field("FrameBufferBlending", enumValue(0, "FB_Overwrite"))]),
  reviewedNode("Synthetic.Modifier", "Engine.ColorModifier", [field("Material", nodeReference("Synthetic.Texture")), field("Color", rawStruct("Color", "11223344"), "authored", "raw"),
    field("RenderTwoSided", false)])]);
const colourModifierRoot = () => loadedProgram("Synthetic.Modifier", [reviewedNode("Synthetic.Modifier", "Engine.ColorModifier", [
  field("Material", nodeReference("Synthetic.Texture")), field("Color", rawStruct("Color", "11223344"), "authored", "raw"), field("RenderTwoSided", false)])]);

const indicesPerNode = 6;

function sectionPlan(nativeRenderSection: number, sunNodes: readonly number[], nodeCount: number): LightmapSectionPlan {
  const nodeIndexRanges = Array.from({ length: nodeCount }, (_, node) => ({ node, firstIndex: node * indicesPerNode, indexCount: indicesPerNode,
    sunAffected: sunNodes.includes(node) }));
  return { kind: "unlit", chunkId: "chunk", primitive: 0, reason: "section-unlit", nativeRenderSection,
    sunAffect: { status: "placed", sunAffectedNodes: [...sunNodes], nodeCount, nodeIndexRanges } };
}

function sectionIndexCountOf(plan: LightmapSectionPlan): number {
  return plan.kind === "unlit" && plan.sunAffect.status === "placed" ? plan.sunAffect.nodeCount * indicesPerNode : 0;
}

const onlyNodeSet = (draw: BspSectionDraw) => {
  expect(draw.nodeSets).toHaveLength(1);
  expect(draw.indexRuns).toEqual([]);
  return draw.nodeSets[0]!;
};

const drawOf = (program: ReturnType<typeof loadedProgram>, plan: LightmapSectionPlan) => {
  if (plan.kind === "gap") throw new Error("gap plan");
  const draw = planBspSectionDraw(program.loaded, program.plan, plan, sectionFlags, sectionIndexCountOf(plan), false);
  if (isBspSectionDrawRefusal(draw)) throw new Error(draw.reason);
  return draw;
};

describe("BSP section draw (RM-31)", () => {
  it("culls a one-sided section with the scene and draws a PF_TwoSided LMSC section without culling", () => {
    expect(onlyNodeSet(drawOf(colourModifierRoot(), sectionPlan(0, [], 1)))).toMatchObject({ cullsWithScene: true, options: { cull: "clockwise" } });
    expect(onlyNodeSet(drawOf(colourModifierRoot(), sectionPlan(1, [], 1)))).toMatchObject({ cullsWithScene: false, options: { cull: "none" } });
  });

  it("wipes a Shader TwoSided when every node is in a sun zone, as the Transient.ColorModifier0 wrapper overwrites it", () => {
    const sheltered = drawOf(twoSidedShader(), sectionPlan(0, [], 2));
    expect(sheltered.sunNodes).toBe("no-node");
    expect(onlyNodeSet(sheltered)).toMatchObject({ sunZone: false, cullsWithScene: false, nodes: [0, 1],
      options: { colourModifierStage: { sunZoneAmbient: false } } });
    const sunDraw = drawOf(twoSidedShader(), sectionPlan(0, [0, 1], 2));
    expect(sunDraw).toMatchObject({ sunNodes: "every-node", wrappedSunNodes: [0, 1] });
    expect(onlyNodeSet(sunDraw)).toMatchObject({ sunZone: true, cullsWithScene: true, options: { colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: true } } });
    expect(sunDraw.reasons).toEqual(["bsp-global-modulation-static-trace"]);
  });

  it("culls a bare TreatAsTwoSided Shader section with the scene on the traced pass value 0 and names no reason for it (RM-37)", () => {
    const treated = drawOf(treatedAsTwoSidedShader(), sectionPlan(0, [], 2));
    expect(onlyNodeSet(treated)).toMatchObject({ cullsWithScene: true });
    expect(treated.reasons).toEqual(drawOf(twoSidedShader(), sectionPlan(0, [], 2)).reasons);
  });

  it("splits a mixed section into a wrapped sun-zone node set and a raw TwoSided node set, and names the RM-39 NONE carry that the frame append order decides", () => {
    const mixed = drawOf(twoSidedShader(), sectionPlan(0, [1, 2], 4));
    expect(mixed.sunNodes).toBe("some-nodes");
    expect(mixed.nodeSets).toMatchObject([
      { sunZone: true, cullsWithScene: true, nodes: [1, 2], options: { cull: "clockwise", colourModifierStage: { sunZoneAmbient: true } } },
      { sunZone: false, cullsWithScene: false, nodes: [0, 3], options: { cull: "none", colourModifierStage: { sunZoneAmbient: false } } }]);
    expect(mixed.indexRuns).toEqual([{ nodeSet: 1, firstIndex: 0, indexCount: 6 }, { nodeSet: 0, firstIndex: 6, indexCount: 12 },
      { nodeSet: 1, firstIndex: 18, indexCount: 6 }]);
    expect(mixed.reasons).toEqual(["bsp-global-modulation-static-trace", nodeSetAppendOrderUnstagedReason]);
  });

  it("draws a sorted mixed section as one-node lists with each node set at its own pass cull and no append order reason (RM-39 0x1068fed0)", () => {
    const sorted = drawOf(sortedTwoSidedShader(), sectionPlan(0, [1, 2], 4));
    expect(sorted.nodeSets.map(set => [set.sunZone, set.cullsWithScene])).toEqual([[true, true], [false, false]]);
    expect(sorted.reasons).not.toContain(nodeSetAppendOrderUnstagedReason);
  });

  it("splits a mixed ColorModifier-rooted section into node sets that differ only in cull, with no wrapper stage", () => {
    const mixed = drawOf(colourModifierRoot(), sectionPlan(0, [0], 2));
    expect(mixed.nodeSets.map(set => [set.sunZone, set.options.colourModifierStage])).toEqual([[true, { modulation: "modulate", sunZoneAmbient: false }],
      [false, { modulation: "modulate", sunZoneAmbient: false }]]);
    expect(mixed.wrappedSunNodes).toEqual([]);
    expect(mixed.reasons).not.toContain(nodeSetAppendOrderUnstagedReason);
  });

  it("keeps a ColorModifier root at its own colour and 1x in a sun zone, with no wrapper stage", () => {
    const sunZone = drawOf(colourModifierRoot(), sectionPlan(0, [0], 1));
    expect(onlyNodeSet(sunZone)).toMatchObject({ sunZone: true, options: { colourModifierStage: { modulation: "modulate", sunZoneAmbient: false } } });
    expect(sunZone.wrappedSunNodes).toEqual([]);
  });

  it("doubles an authored ColorModifier stage under a FinalBlend root in any zone and names no stage order, since RM-33 draws it after the lightmap", () => {
    const authored = drawOf(colourModifierUnderFinalBlend(), sectionPlan(0, [], 1));
    expect(onlyNodeSet(authored)).toMatchObject({ options: { colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: false } } });
    expect(authored.reasons).toEqual(["bsp-global-modulation-static-trace"]);
  });

  it("refuses a render section the lighting payload does not list", () => {
    expect(planBspSectionDraw(colourModifierRoot().loaded, colourModifierRoot().plan, sectionPlan(2, [], 1) as Exclude<LightmapSectionPlan, { kind: "gap" }>,
      sectionFlags, indicesPerNode, false)).toEqual({ refusal: "lighting-gap", reason: `${renderSectionOutsidePayloadReason}:2` });
  });

  it.each([["a node range short of the section indices", indicesPerNode * 4 + 3], ["node ranges past the section indices", indicesPerNode * 3]])(
    "refuses a mixed section with %s, since its node set sub-meshes would drop or redraw primitive indices", (_, sectionIndexCount) => {
      expect(planBspSectionDraw(twoSidedShader().loaded, twoSidedShader().plan, sectionPlan(0, [1, 2], 4) as Exclude<LightmapSectionPlan, { kind: "gap" }>,
        sectionFlags, sectionIndexCount, false)).toEqual({ refusal: "lighting-gap", reason: `${nodeIndexRunsUntiledReason}:0` });
    });

  it("refuses a mixed section whose node ranges overlap", () => {
    const plan = sectionPlan(0, [1, 2], 4);
    if (plan.kind !== "unlit" || plan.sunAffect.status !== "placed") throw new Error("placed unlit plan expected");
    const overlapping = { ...plan, sunAffect: { ...plan.sunAffect, nodeIndexRanges: plan.sunAffect.nodeIndexRanges.map(range =>
      range.node === 2 ? { ...range, firstIndex: range.firstIndex - 1 } : range) } };
    expect(planBspSectionDraw(twoSidedShader().loaded, twoSidedShader().plan, overlapping, sectionFlags, indicesPerNode * 4, false))
      .toEqual({ refusal: "lighting-gap", reason: `${nodeIndexRunsUntiledReason}:0` });
  });

  describe("the sun-zone wrapper stage of a drawn material", () => {
    let engine: NullEngine, scene: Scene;
    beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
    afterEach(() => { scene.dispose(); engine.dispose(); });

    const byteMaximum = 255, modulate2xFactor = 2;
    const textureRoot = () => loadedProgram("Synthetic.Texture", []);
    const wrappedMaterial = () => {
      const { loaded, plan } = textureRoot();
      const draw = drawOf(textureRoot(), sectionPlan(0, [0], 1));
      return createNativeMaterial(scene, { ...loaded, plan, texturePixels: new Map([[image.sha256, { width: 1, height: 1, rgba: new Uint8Array(4) }]]) },
        { lighting: "lightmap-modulate2x", bspDraw: onlyNodeSet(draw).options });
    };
    const drawnWrapperFactor = (native: ReturnType<typeof wrappedMaterial>, ambientRgb: readonly [number, number, number] | null) => {
      const writes = vi.spyOn(native.material, "setColor4");
      native.setBspAmbient(ambientRgb);
      const uniform = writes.mock.calls.filter(([name]) => name === bspAmbientUniformName).at(-1)![1] as Color4;
      const fragmentSource = (native.material.shaderPath as { fragmentSource: string }).fragmentSource;
      const glslScale = Number(new RegExp(`${bspAmbientUniformName}\\.rgb \\* ([0-9.]+)`).exec(fragmentSource)![1]);
      const weight = uniform.a;
      return [uniform.r, uniform.g, uniform.b].map(channel => 1 + (channel * glslScale - 1) * weight);
    };

    it.each(fixtures.bspAmbientTimeenv0.map(row => [row.hour, row.value] as const))(
      "multiplies a sun-zone node by 2C/255 of the timeenv0 BSPAmbient row at hour %s before the clamp", (hour, value) => {
        const ambient = hourlyEnvironmentAt(hour).bspAmbient;
        expect(ambient).toEqual({ status: "resolved", value });
        const native = wrappedMaterial();
        const factor = drawnWrapperFactor(native, value as unknown as readonly [number, number, number]);
        value.forEach((channel, index) => expect(factor[index]).toBeCloseTo(channel * modulate2xFactor / byteMaximum, 6));
        native.dispose();
      });

    it("draws no factor while BSPAmbient is unresolved and leaves the drawn alpha as the live wrapper alpha 255 leaves it", () => {
      const native = wrappedMaterial();
      expect(drawnWrapperFactor(native, null)).toEqual([1, 1, 1]);
      expect(fixtures.wrapperLiveColour.colourBgra[3]).toBe(byteMaximum);
      const fragmentSource = (native.material.shaderPath as { fragmentSource: string }).fragmentSource;
      expect(fragmentSource.split("\n").find(line => line.includes("gl_FragColor"))).toMatch(/clamp\(ue2Value\d+\.a, 0\.0, 1\.0\)\);$/);
      native.dispose();
    });
  });
});
