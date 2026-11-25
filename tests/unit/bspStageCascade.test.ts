import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-sun-pass-rm33-fixtures.json?raw";
import { buildFragmentChain } from "../../src/materials/ue2/babylon/fragmentChain";
import type { BspColourModifierStage } from "../../src/materials/ue2/model/bspColourModifierStage";
import { LIGHTING_CONSTANTS } from "../../src/materials/ue2/model/constants/lightingConstants";
import type { LightmapLighting } from "../../src/materials/ue2/model/lighting";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan, type CompiledMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { evaluateGlslChannel, stagedLightmapColourExpression } from "../support/glslChannelExpression";
import {
  enumValue, field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor, type FixtureProgramNode,
} from "../support/materialProgramFixture";

type Rgb = readonly [number, number, number];
interface ClampExample { readonly case: string; readonly baseRgb: Rgb; readonly lightmapRgb: Rgb; readonly bspAmbientRgb: Rgb; readonly afterColourModifierStage: Rgb }
interface Fixtures { readonly wrapperAlpha: { readonly value: number }; readonly clampExamples: readonly ClampExample[] }

const fixtures = JSON.parse(fixturesText) as Fixtures;
const byteMaximum = 255;
const image = textureImageFor(swatchTexturePng());
const colourModifier = (id: string, inner: string) => reviewedNode(id, "Engine.ColorModifier", [field("Material", nodeReference(inner)),
  field("Color", rawStruct("Color", "11223344"), "authored", "raw"), field("RenderTwoSided", false)]);
const finalBlend = (id: string, inner: string) =>
  reviewedNode(id, "Engine.FinalBlend", [field("Material", nodeReference(inner)), field("FrameBufferBlending", enumValue(0, "FB_Overwrite"))]);

function compiled(root: string, nodes: FixtureProgramNode[]): CompiledMaterialStagePlan {
  const plan = compileMaterialStagePlan(parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, [...nodes, swatchTextureNode("Synthetic.Texture", image)])))));
  if (plan.status !== "compiled") throw new Error(`${root} did not compile: ${plan.reasons.join(", ")}`);
  return plan;
}

function drawnRgb(plan: CompiledMaterialStagePlan, lighting: LightmapLighting, stage: BspColourModifierStage, stageColour: string, example: ClampExample): number[] {
  const source = buildFragmentChain(plan, lighting, stage).fragmentSource, { rgb } = stagedLightmapColourExpression(source);
  const lightmapSample = /texture2D\(ue2Lightmap, [^)]*\)\.rgb/.exec(rgb)![0];
  return [0, 1, 2].map(channel => evaluateGlslChannel(rgb, { [lightmapSample]: example.lightmapRgb[channel]!, "ue2Value0.rgb": example.baseRgb[channel]!,
    [`${stageColour}.rgb`]: example.bspAmbientRgb[channel]! / byteMaximum, ue2SunAffectWeight: 1 }));
}

const textureRoot = () => compiled("Synthetic.Texture", []);
const colourModifierUnderFinalBlend = () => compiled("Synthetic.Blend", [finalBlend("Synthetic.Blend", "Synthetic.Modifier"),
  colourModifier("Synthetic.Modifier", "Synthetic.Texture")]);
const colourModifierRoot = () => compiled("Synthetic.Modifier", [colourModifier("Synthetic.Modifier", "Synthetic.Texture")]);

describe("BSP stage cascade: base, lightmap, then ColorModifier, clamped after each stage (RM-33)", () => {
  it.each(fixtures.clampExamples.map(example => [example.case, example] as const))(
    "draws the sun-zone wrapper case %s as clamp(2 * clamp(2 * B * LM) * BSPAmbient)", (_, example) => {
      const drawn = drawnRgb(textureRoot(), "lightmap-modulate2x", { modulation: "modulate2x", sunZoneAmbient: true }, "ue2BspAmbient", example);
      drawn.forEach((channel, index) => expect(channel).toBeCloseTo(example.afterColourModifierStage[index]!, 5));
    });

  it.each(fixtures.clampExamples.map(example => [example.case, example] as const))(
    "draws an authored ColorModifier under a FinalBlend root after the lightmap as clamp(2 * clamp(2 * B * LM) * C) for %s", (_, example) => {
      const drawn = drawnRgb(colourModifierUnderFinalBlend(), "lightmap-modulate2x", { modulation: "modulate2x", sunZoneAmbient: false }, "ue2Colour0", example);
      drawn.forEach((channel, index) => expect(channel).toBeCloseTo(example.afterColourModifierStage[index]!, 5));
    });

  it.each(fixtures.clampExamples.map(example => [example.case, example] as const))(
    "keeps a ColorModifier root at clamp(clamp(B * LM) * C), the pixels it drew before RM-33, for %s", (_, example) => {
      const drawn = drawnRgb(colourModifierRoot(), "lightmap-modulate", { modulation: "modulate", sunZoneAmbient: false }, "ue2Colour0", example);
      drawn.forEach((channel, index) =>
        expect(channel).toBeCloseTo(example.baseRgb[index]! * example.lightmapRgb[index]! * example.bspAmbientRgb[index]! / byteMaximum, 6));
    });

  it("keeps the base alpha times the stage colour alpha, which the alpha test reads, and takes the 0x1066aa9d wrapper alpha", () => {
    expect(stagedLightmapColourExpression(buildFragmentChain(colourModifierUnderFinalBlend(), "lightmap-modulate2x",
      { modulation: "modulate2x", sunZoneAmbient: false }).fragmentSource).alpha).toBe("ue2Value0.a * ue2Colour0.a");
    expect(LIGHTING_CONSTANTS.bspAmbientWrapperAlpha.runtimeDefault).toBe(fixtures.wrapperAlpha.value);
  });
});
