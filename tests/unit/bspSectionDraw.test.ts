import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { shaderTwoSidedGateUnnamedReason } from "../../src/materials/ue2/model/blendTable";
import { LIGHTING_CONSTANTS } from "../../src/materials/ue2/model/constants/lightingConstants";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { BSP_DRAW_CULL_CONSTANTS } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";
import {
  bspAmbientSamplerUnreplayedReason, bspAmbientStageOrderUnresolvedReason, planBspSectionDraw, renderSectionOutsidePayloadReason, sectionMixedSunCullReason,
} from "../../src/scene/world/lighting/bspSectionDraw";
import type { LightmapSectionPlan } from "../../src/scene/world/lighting/tileLightmapSections";
import { hourlyEnvironmentAt } from "../support/hourlyLightingInputsFixture";
import {
  enumValue, field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, type FixtureProgramNode,
} from "../support/materialProgramFixture";

interface Fixtures {
  readonly worldFlagDistribution: { readonly rows: readonly { readonly polyFlagsHex: string; readonly hasPFTwoSided: boolean }[] };
  readonly bspAmbientTimeenv0: readonly { readonly hour: number; readonly value: readonly number[] }[];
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
const colourModifierUnderFinalBlend = () => loadedProgram("Synthetic.Blend", [reviewedNode("Synthetic.Blend", "Engine.FinalBlend", [
  field("Material", nodeReference("Synthetic.Modifier")), field("FrameBufferBlending", enumValue(0, "FB_Overwrite"))]),
  reviewedNode("Synthetic.Modifier", "Engine.ColorModifier", [field("Material", nodeReference("Synthetic.Texture")), field("Color", rawStruct("Color", "11223344"), "authored", "raw"),
    field("RenderTwoSided", false)])]);
const colourModifierRoot = () => loadedProgram("Synthetic.Modifier", [reviewedNode("Synthetic.Modifier", "Engine.ColorModifier", [
  field("Material", nodeReference("Synthetic.Texture")), field("Color", rawStruct("Color", "11223344"), "authored", "raw"), field("RenderTwoSided", false)])]);

function sectionPlan(nativeRenderSection: number, sunNodes: readonly number[], nodeCount: number): LightmapSectionPlan {
  const vertexWeights = Float32Array.from({ length: nodeCount * 4 }, (_, vertex) => (sunNodes.includes(Math.floor(vertex / 4)) ? 1 : 0));
  return { kind: "unlit", chunkId: "chunk", primitive: 0, reason: "section-unlit", nativeRenderSection,
    sunAffect: { status: "placed", sunAffectedNodes: [...sunNodes], nodeCount, vertexWeights } };
}

const drawOf = (program: ReturnType<typeof loadedProgram>, plan: LightmapSectionPlan) => {
  if (plan.kind === "gap") throw new Error("gap plan");
  const draw = planBspSectionDraw(program.loaded, program.plan, plan, sectionFlags);
  if (typeof draw === "string") throw new Error(draw);
  return draw;
};

describe("BSP section draw (RM-31)", () => {
  it("culls a one-sided section with the scene and draws a PF_TwoSided LMSC section without culling", () => {
    expect(drawOf(colourModifierRoot(), sectionPlan(0, [], 1))).toMatchObject({ cullsWithScene: true, options: { cull: "clockwise" } });
    expect(drawOf(colourModifierRoot(), sectionPlan(1, [], 1))).toMatchObject({ cullsWithScene: false, options: { cull: "none" } });
  });

  it("wipes a Shader TwoSided when every node is in a sun zone, as the Transient.ColorModifier0 wrapper overwrites it", () => {
    expect(drawOf(twoSidedShader(), sectionPlan(0, [], 2))).toMatchObject({ sunNodes: "no-node", cullsWithScene: false, sunVertexWeights: null });
    const sunDraw = drawOf(twoSidedShader(), sectionPlan(0, [0, 1], 2));
    expect(sunDraw).toMatchObject({ sunNodes: "every-node", cullsWithScene: true, options: { colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: true } } });
    expect(sunDraw.reasons).toContain(bspAmbientSamplerUnreplayedReason);
    expect([...sunDraw.sunVertexWeights!]).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it("names the unnamed Shader TwoSided gate bit while a bare Shader section keeps its own TwoSided, not once the wrapper wipes it in every node", () => {
    expect(drawOf(twoSidedShader(), sectionPlan(0, [], 2)).reasons).toContain(shaderTwoSidedGateUnnamedReason);
    expect(drawOf(twoSidedShader(), sectionPlan(0, [0, 1], 2)).reasons).not.toContain(shaderTwoSidedGateUnnamedReason);
  });

  it("names a section whose sun and sheltered nodes would cull differently and keeps the unwrapped cull", () => {
    const mixed = drawOf(twoSidedShader(), sectionPlan(0, [1], 2));
    expect(mixed).toMatchObject({ sunNodes: "some-nodes", cullsWithScene: false });
    expect(mixed.reasons).toEqual(expect.arrayContaining([shaderTwoSidedGateUnnamedReason, sectionMixedSunCullReason]));
    expect([...mixed.sunVertexWeights!]).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
  });

  it("keeps a ColorModifier root at its own colour and 1x in a sun zone, with no wrapper stage", () => {
    expect(drawOf(colourModifierRoot(), sectionPlan(0, [0], 1))).toMatchObject({ sunVertexWeights: null,
      options: { colourModifierStage: { modulation: "modulate", sunZoneAmbient: false } } });
  });

  it("names the unresolved stage order for an authored ColorModifier stage doubled under a FinalBlend root in any zone, but not for a 1x ColorModifier root", () => {
    const authored = drawOf(colourModifierUnderFinalBlend(), sectionPlan(0, [], 1));
    expect(authored).toMatchObject({ sunVertexWeights: null, options: { colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: false } } });
    expect(authored.reasons).toContain(bspAmbientStageOrderUnresolvedReason);
    expect(drawOf(colourModifierRoot(), sectionPlan(0, [0], 1)).reasons).not.toContain(bspAmbientStageOrderUnresolvedReason);
  });

  it("refuses a render section the lighting payload does not list", () => {
    expect(planBspSectionDraw(colourModifierRoot().loaded, colourModifierRoot().plan, sectionPlan(2, [], 1) as Exclude<LightmapSectionPlan, { kind: "gap" }>,
      sectionFlags)).toBe(`${renderSectionOutsidePayloadReason}:2`);
  });

  it.each(fixtures.bspAmbientTimeenv0.map(row => [row.hour, row.value] as const))(
    "samples timeenv0 BSPAmbient at hour %s as the DB-4 row, so the MODULATE2X wrapper factor is 2C/255 before the clamp", (hour, value) => {
      const ambient = hourlyEnvironmentAt(hour).bspAmbient;
      expect(ambient).toEqual({ status: "resolved", value });
      const factor = value.map(channel => channel / 255 * LIGHTING_CONSTANTS.globalModulationModulate2xScale.runtimeDefault);
      expect(factor).toEqual(value.map(channel => 2 * channel / 255));
    });
});
